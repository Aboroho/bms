'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { ActionResult } from '@/lib/http/action-result';

/**
 * Shared client helper for calling server actions: tracks pending state, surfaces the
 * result as a toast and refreshes the current route on success.
 */
export function useAction() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const execute = async <T>(
    fn: () => Promise<ActionResult<T>>,
    options: { success?: string; onSuccess?: (data: T) => void; refresh?: boolean; key?: string } = {},
  ): Promise<ActionResult<T>> => {
    setBusyKey(options.key ?? 'default');
    try {
      const result = await fn();
      if (result.ok) {
        toast.success(options.success ?? result.message ?? 'Saved.');
        options.onSuccess?.(result.data);
        if (options.refresh !== false) startTransition(() => router.refresh());
      } else {
        toast.error(result.message ?? 'The action could not be completed.');
      }
      return result;
    } catch {
      const failure = { ok: false as const, message: 'Could not reach the server. Please retry.' };
      toast.error(failure.message);
      return failure;
    } finally {
      setBusyKey(null);
    }
  };

  return { execute, isPending, busyKey, router };
}
