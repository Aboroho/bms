'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { Select } from '@/components/ui/input';
import { cn } from '@/lib/utilities/cn';

/** URL-driven filter dropdown used across list pages. */
export function FilterSelect({
  paramName,
  options,
  placeholder,
  className,
}: {
  paramName: string;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const current = searchParams.get(paramName) ?? '';

  const update = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(paramName, value);
    else params.delete(paramName);
    params.delete('page');
    startTransition(() => router.replace(`${pathname}?${params.toString()}`));
  };

  return (
    <div className={cn('relative', className)}>
      <Select value={current} onChange={(event) => update(event.target.value)} aria-label={placeholder ?? paramName}>
        <option value="">{placeholder ?? 'All'}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {isPending ? <Loader2 className="absolute right-8 top-2.5 size-4 animate-spin text-muted-foreground" /> : null}
    </div>
  );
}
