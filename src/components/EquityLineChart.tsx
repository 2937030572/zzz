'use client';

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import { fmt, fmtSigned, fmtTick } from '@/lib/format';
import type { ChartData } from '@/hooks/useTradeStats';
import { useCurrency } from './CurrencyContext';

export type EquityChartMode = 'pnl' | 'balance';

/**
 * 图表单独成文件，由 EquityChart 在展开时动态加载。
 * recharts 体积较大，而走势图默认折叠，不应进入首屏 bundle。
 */
export default function EquityLineChart({
  points,
  mode = 'pnl',
}: {
  points: ChartData['points'];
  mode?: EquityChartMode;
}) {
  const currency = useCurrency();
  const isPnl = mode === 'pnl';
  const dataKey = isPnl ? 'cumulativePL' : 'balance';
  const seriesName = isPnl ? '累计交易盈亏' : '账户余额';

  return (
    <div className="text-muted-foreground h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid stroke="currentColor" strokeDasharray="3 3" opacity={0.15} />
          <XAxis
            dataKey="date"
            tick={{ fill: 'currentColor', fontSize: 12 }}
            tickLine={false}
            axisLine={{ stroke: 'currentColor', opacity: 0.2 }}
            minTickGap={24}
          />
          <YAxis
            tick={{ fill: 'currentColor', fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(value: unknown) => fmtTick(value, currency)}
            width={64}
          />
          {isPnl && <ReferenceLine y={0} stroke="currentColor" strokeDasharray="4 4" opacity={0.35} />}
          <Tooltip
            contentStyle={{
              backgroundColor: 'var(--popover)',
              border: '1px solid var(--border)',
              borderRadius: '12px',
              color: 'var(--popover-foreground)',
              fontSize: 13,
            }}
            labelFormatter={(_label, payload) => {
              const p = payload?.[0]?.payload as ChartData['points'][number] | undefined;
              return p ? `${p.fullDate}（当日 ${fmtSigned(p.dailyPL, { currency })}）` : '';
            }}
            formatter={(value: unknown) => [isPnl ? fmtSigned(value, { currency }) : fmt(value, { currency }), seriesName]}
          />
          <Line
            type="monotone"
            dataKey={dataKey}
            stroke="currentColor"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
            name={seriesName}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
