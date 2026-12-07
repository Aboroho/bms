import { formatMoney, formatQty, type DecimalLike } from '@/lib/formatting/money';
import { cn } from '@/lib/utilities/cn';

/** Consistent monetary rendering — tabular figures, right aligned in tables. */
export function Money({
  value,
  currency = 'BDT',
  className,
  signed,
  muted,
}: {
  value: DecimalLike | null | undefined;
  currency?: string;
  className?: string;
  signed?: boolean;
  muted?: boolean;
}) {
  const formatted = formatMoney(value, currency);
  const numeric = Number(value ?? 0);
  return (
    <span
      className={cn(
        'tabular whitespace-nowrap',
        muted && 'text-muted-foreground',
        signed && numeric > 0 && 'text-success',
        signed && numeric < 0 && 'text-destructive',
        className,
      )}
    >
      {formatted}
    </span>
  );
}

export function Qty({
  value,
  className,
  muted,
}: {
  value: DecimalLike | null | undefined;
  className?: string;
  muted?: boolean;
}) {
  return (
    <span className={cn('tabular whitespace-nowrap', muted && 'text-muted-foreground', className)}>{formatQty(value)}</span>
  );
}
