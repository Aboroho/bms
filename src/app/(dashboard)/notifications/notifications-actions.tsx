'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CheckCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { markAllNotificationsReadAction } from '@/server/actions/notification-actions';

export function NotificationsActions({ hasUnread }: { hasUnread: boolean }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  const markAll = async () => {
    setSaving(true);
    const result = await markAllNotificationsReadAction();
    setSaving(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Done.');
    router.refresh();
  };

  return (
    <Button variant="outline" size="sm" onClick={markAll} loading={saving} disabled={!hasUnread}>
      <CheckCheck className="size-4" /> Mark all read
    </Button>
  );
}
