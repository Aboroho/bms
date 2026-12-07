'use client';

import { Cell, Legend, Pie, PieChart, Tooltip } from 'recharts';
import { ChartShell, CHART_COLORS } from './chart-shell';

const COLORS = [CHART_COLORS.primary, CHART_COLORS.success, CHART_COLORS.warning, CHART_COLORS.destructive, CHART_COLORS.muted, CHART_COLORS.purple];

export function OrderStatusChart({ data }: { data: Array<{ status: string; count: number }> }) {
  const label = (status: string) =>
    status
      .replaceAll('_', ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <ChartShell isEmpty={data.length === 0} height={240}>
      <PieChart>
        <Pie data={data} dataKey="count" nameKey="status" innerRadius={52} outerRadius={80} paddingAngle={2} strokeWidth={0}>
          {data.map((entry, index) => (
            <Cell key={entry.status} fill={COLORS[index % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip
          contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid hsl(214 32% 91%)' }}
          formatter={(value: number, name: string) => [value, label(name)]}
        />
        <Legend
          verticalAlign="middle"
          align="right"
          layout="vertical"
          iconSize={8}
          formatter={(value: string) => <span className="text-xs text-muted-foreground">{label(value)}</span>}
        />
      </PieChart>
    </ChartShell>
  );
}
