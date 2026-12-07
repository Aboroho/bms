'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { runJobNowAction } from '@/server/actions/job-actions';

export function JobsRunner({ jobName }: { jobName: string }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    const result = await runJobNowAction(jobName);
    setRunning(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Finished.');
    router.refresh();
  };

  return (
    <Button variant="outline" size="sm" onClick={run} loading={running}>
      <Play className="size-3.5" /> Run now
    </Button>
  );
}
