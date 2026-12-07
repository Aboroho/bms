'use client';

import { Area, AreaChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartShell, AXIS_PROPS, CHART_COLORS } from './chart-shell';
import { formatCompactMoney } from '@/lib/formatting/money';

export interface TrendPoint {
  date: string;
  label: string;
  revenue: number;
  orders: number;
}

export function SalesTrendChart({ data }: { data: TrendPoint[] }) {
  return (
    <ChartShell isEmpty={data.every((point) => point.revenue === 0)} height={260}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_COLORS.primary} stopOpacity={0.25} />
            <stop offset="100%" stopColor={CHART_COLORS.primary} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(214 32% 94%)" vertical={false} />
        <XAxis dataKey="label" {...AXIS_PROPS} minTickGap={16} />
        <YAxis {...AXIS_PROPS} width={56} tickFormatter={(value: number) => formatCompactMoney(value)} />
        <Tooltip
          contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid hsl(214 32% 91%)' }}
          formatter={(value: number, name) => [name === 'revenue' ? formatCompactMoney(value) : value, name === 'revenue' ? 'Revenue' : 'Orders']}
        />
        <Area type="monotone" dataKey="revenue" stroke={CHART_COLORS.primary} strokeWidth={2} fill="url(#revenueFill)" />
      </AreaChart>
    </ChartShell>
  );
}
