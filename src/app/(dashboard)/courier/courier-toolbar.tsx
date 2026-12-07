'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { syncCourierStatusesAction } from '@/server/actions/courier-actions';

export function CourierToolbar({
  configured,
  canSubmit: _canSubmit,
  canSync,
}: {
  configured: boolean;
  canSubmit: boolean;
  canSync: boolean;
}) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);

  const sync = async () => {
    setSyncing(true);
    const result = await syncCourierStatusesAction();
    setSyncing(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Synced.');
    router.refresh();
  };

  return (
    <div className="flex items-center gap-2">
      {canSync ? (
        <Button variant="outline" size="sm" onClick={sync} loading={syncing} disabled={!configured}>
          <RefreshCw className="size-4" /> Sync statuses
        </Button>
      ) : null}
    </div>
  );
}
