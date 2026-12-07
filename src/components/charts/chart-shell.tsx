'use client';

import { ResponsiveContainer } from 'recharts';
import { cn } from '@/lib/utilities/cn';

/**
 * Chart wrapper ensuring consistent height and a no-data state. Recharts needs a fixed
 * parent height, which is the usual source of "blank chart" bugs.
 */
export function ChartShell({
  children,
  height = 260,
  isEmpty,
  emptyLabel = 'No data for the selected period',
  className,
}: {
  children: React.ReactNode;
  height?: number;
  isEmpty?: boolean;
  emptyLabel?: string;
  className?: string;
}) {
  if (isEmpty) {
    return (
      <div className={cn('flex items-center justify-center text-sm text-muted-foreground', className)} style={{ height }}>
        {emptyLabel}
      </div>
    );
  }
  return (
    <div className={className} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children as React.ReactElement}
      </ResponsiveContainer>
    </div>
  );
}

export const CHART_COLORS = {
  primary: 'hsl(221 83% 53%)',
  success: 'hsl(142 71% 35%)',
  warning: 'hsl(32 95% 44%)',
  destructive: 'hsl(0 72% 51%)',
  muted: 'hsl(215 16% 65%)',
  purple: 'hsl(262 83% 58%)',
  teal: 'hsl(173 80% 36%)',
};

export const AXIS_PROPS = {
  tick: { fontSize: 11, fill: 'hsl(215 16% 47%)' },
  axisLine: { stroke: 'hsl(214 32% 91%)' },
  tickLine: false,
} as const;
