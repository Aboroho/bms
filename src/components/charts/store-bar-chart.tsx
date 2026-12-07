'use client';

import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis, Cell } from 'recharts';
import { ChartShell, AXIS_PROPS, CHART_COLORS } from './chart-shell';
import { formatCompactMoney } from '@/lib/formatting/money';

export function StoreBarChart({ data }: { data: Array<{ name: string; revenue: number; profit: number }> }) {
  return (
    <ChartShell isEmpty={data.length === 0} height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(214 32% 94%)" vertical={false} />
        <XAxis dataKey="name" {...AXIS_PROPS} interval={0} tick={{ ...AXIS_PROPS.tick, fontSize: 10 }} />
        <YAxis {...AXIS_PROPS} width={56} tickFormatter={(value: number) => formatCompactMoney(value)} />
        <Tooltip
          contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid hsl(214 32% 91%)' }}
          formatter={(value: number, name) => [formatCompactMoney(value), name === 'revenue' ? 'Revenue' : 'Gross profit']}
        />
        <Bar dataKey="revenue" radius={[4, 4, 0, 0]} maxBarSize={44}>
          {data.map((entry, index) => (
            <Cell key={entry.name} fill={index === 0 ? CHART_COLORS.primary : CHART_COLORS.teal} />
          ))}
        </Bar>
      </BarChart>
    </ChartShell>
  );
}
