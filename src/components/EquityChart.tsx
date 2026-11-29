'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { ChartData } from '@/hooks/useTradeStats';
import type { EquityChartMode } from './EquityLineChart';
import { cn } from '@/lib/utils';
import { CardHeading, Stat, toneOf } from './primitives';

/** 展开时才加载：recharts 体积较大，而走势图默认折叠，不该进入首屏 bundle */
const EquityLineChart = dynamic(() => import('./EquityLineChart'), {
  ssr: false,
  loading: () => <div className="h-64 w-full animate-pulse rounded-lg bg-muted/40" />,
});

interface Props {
  balance: number;
  chartData: ChartData | null;
}

export function EquityChart({ balance, chartData }: Props) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<EquityChartMode>('pnl');

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Card className="overflow-hidden">
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer">
            <CardHeading
              title="资产走势"
              hint="支持「纯交易盈亏」与「账户余额」双视角，剥离出入金干扰"
              action={
                <span className="text-muted-foreground">
                  {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </span>
              }
            />
          </CardHeader>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <CardContent className="space-y-4">
            {!chartData ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                暂无数据，添加交易或出入金后即可查看走势
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat label="当前余额" value={balance} />
                  <Stat label="累计盈利" value={chartData.totalPL} tone={toneOf(chartData.totalPL)} signed />
                  <Stat label="净投入（入金-出金）" value={chartData.totalDep - chartData.totalWit} />
                  <Stat
                    label="收益率"
                    value={Number(chartData.returnRate)}
                    tone={toneOf(Number(chartData.returnRate))}
                    format="percent"
                    signed
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
                    {(
                      [
                        { id: 'pnl', label: '纯交易累计盈亏' },
                        { id: 'balance', label: '账户余额曲线' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMode(opt.id)}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs transition-colors',
                          mode === opt.id
                            ? 'bg-card font-medium text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {mode === 'pnl'
                      ? '仅累计已平仓交易盈亏，反映真实交易曲线'
                      : '包含入金与出金变动，反映账户真实余额'}
                  </span>
                </div>

                {/* 仅在展开后渲染，recharts 此时才下载 */}
                {open && <EquityLineChart points={chartData.points} mode={mode} />}
              </>
            )}
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
