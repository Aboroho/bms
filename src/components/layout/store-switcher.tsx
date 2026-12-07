'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Building2, Loader2 } from 'lucide-react';
import { Select } from '@/components/ui/input';

/**
 * Active store context. Changing it persists to the session server-side, so every
 * subsequent query is scoped without relying on a client-side value.
 */
export function StoreSwitcher({
  stores,
  activeStoreId,
  canChooseAll,
}: {
  stores: Array<{ id: string; name: string }>;
  activeStoreId: string | null;
  canChooseAll: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  if (stores.length === 0) return null;
  if (stores.length === 1 && !canChooseAll) {
    return (
      <span className="hidden items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs text-muted-foreground sm:flex">
        <Building2 className="size-3.5" />
        {stores[0].name}
      </span>
    );
  }

  const change = async (storeId: string) => {
    await fetch('/api/auth/active-store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: storeId || null }),
    });
    startTransition(() => router.refresh());
  };

  return (
    <div className="relative">
      <Select
        value={activeStoreId ?? ''}
        onChange={(event) => change(event.target.value)}
        className="h-8 w-[168px] pr-7 text-xs"
        aria-label="Active store"
      >
        {canChooseAll ? <option value="">All stores</option> : null}
        {stores.map((store) => (
          <option key={store.id} value={store.id}>
            {store.name}
          </option>
        ))}
      </Select>
      {isPending ? <Loader2 className="absolute right-2 top-2 size-3.5 animate-spin text-muted-foreground" /> : null}
    </div>
  );
}
