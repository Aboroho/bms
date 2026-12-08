import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utilities/cn';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-2xs font-medium transition-colors whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary/10 text-primary',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        success: 'border-transparent bg-success/10 text-success',
        warning: 'border-transparent bg-warning/10 text-warning',
        destructive: 'border-transparent bg-destructive/10 text-destructive',
        outline: 'text-foreground',
        muted: 'border-transparent bg-muted text-muted-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export function Badge({
  className,
  variant,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

/**
 * Maps every operational status in the system to a consistent badge colour so the same
 * state always looks the same across orders, couriers, payments and returns.
 */
const STATUS_TONES: Record<string, VariantProps<typeof badgeVariants>['variant']> = {
  // order
  DRAFT: 'muted',
  ON_HOLD: 'warning',
  CONFIRMED: 'default',
  PENDING_DISPATCH: 'default',
  DISPATCHED: 'default',
  DELIVERED: 'success',
  PARTIALLY_DELIVERED: 'success',
  RETURN_REQUESTED: 'warning',
  RETURN_PROCESSING: 'warning',
  RETURNED: 'secondary',
  DAMAGED: 'destructive',
  NON_SELLABLE: 'muted',
  SELLABLE: 'success',
  CANCELLED: 'destructive',
  // courier
  NOT_SUBMITTED: 'muted',
  SUBMITTING: 'default',
  SUBMISSION_FAILED: 'destructive',
  SUBMITTED: 'default',
  IN_REVIEW: 'warning',
  PENDING: 'default',
  HOLD: 'warning',
  UNKNOWN: 'warning',
  // payment
  UNPAID: 'muted',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
  COD_PENDING: 'warning',
  COD_COLLECTED_UNSETTLED: 'warning',
  COD_SETTLED: 'success',
  REFUND_PENDING: 'warning',
  PARTIALLY_REFUNDED: 'warning',
  REFUNDED: 'secondary',
  // inventory
  NOT_ALLOCATED: 'muted',
  PARTIALLY_RESERVED: 'warning',
  RESERVED: 'default',
  RELEASED: 'muted',
  RESTOCKED: 'success',
  // returns
  REQUESTED: 'warning',
  APPROVED: 'default',
  IN_TRANSIT: 'default',
  RECEIVED: 'default',
  INSPECTED: 'default',
  COMPLETED: 'success',
  REJECTED: 'destructive',
  // generic
  ACTIVE: 'success',
  INACTIVE: 'muted',
  SUSPENDED: 'warning',
  DISABLED: 'muted',
  ARCHIVED: 'muted',
  // settlement
  NEEDS_REVIEW: 'destructive',
  MATCHED: 'success',
  PARTIALLY_MATCHED: 'warning',
  RECONCILED: 'success',
  REVERSED: 'secondary',
  UNMATCHED: 'warning',
  POSTED: 'success',
  LOCKED: 'warning',
  CLOSED: 'secondary',
  OPEN: 'success',
  PAID_STATUS: 'success',
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const tone = STATUS_TONES[status] ?? 'secondary';
  const label = status
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return (
    <Badge variant={tone} className={className}>
      {label}
    </Badge>
  );
}
