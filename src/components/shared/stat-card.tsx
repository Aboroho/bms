import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utilities/cn';

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  href,
  tone = 'default',
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: LucideIcon;
  href?: string;
  tone?: 'default' | 'success' | 'warning' | 'destructive' | 'primary';
}) {
  const tones = {
    default: 'text-foreground',
    success: 'text-success',
    warning: 'text-warning',
    destructive: 'text-destructive',
    primary: 'text-primary',
  } as const;

  const content = (
    <div className="card-surface flex items-start justify-between gap-3 p-4 transition-shadow hover:shadow-md">
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className={cn('tabular text-2xl font-semibold tracking-tight', tones[tone])}>{value}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {Icon ? (
        <div className="rounded-md bg-muted p-2">
          <Icon className={cn('size-4', tones[tone])} />
        </div>
      ) : null}
    </div>
  );

  return href ? (
    <Link href={href} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg">
      {content}
    </Link>
  ) : (
    content
  );
}
