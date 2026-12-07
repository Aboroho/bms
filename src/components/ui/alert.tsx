import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utilities/cn';

const alertVariants = cva('relative flex gap-3 rounded-md border px-4 py-3 text-sm', {
  variants: {
    variant: {
      default: 'bg-muted/50 text-foreground',
      info: 'border-primary/20 bg-primary/5 text-primary',
      success: 'border-success/20 bg-success/5 text-success',
      warning: 'border-warning/30 bg-warning/5 text-warning',
      destructive: 'border-destructive/30 bg-destructive/5 text-destructive',
    },
  },
  defaultVariants: { variant: 'default' },
});

const ICONS = { default: Info, info: Info, success: CheckCircle2, warning: TriangleAlert, destructive: AlertCircle };

export function Alert({
  className,
  variant,
  title,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants> & { title?: string }) {
  const Icon = ICONS[variant ?? 'default'];
  return (
    <div role="alert" className={cn(alertVariants({ variant }), className)} {...props}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="space-y-1">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className="text-foreground/90 [&_a]:underline">{children}</div> : null}
      </div>
    </div>
  );
}
