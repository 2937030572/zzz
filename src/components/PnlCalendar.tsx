'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { DailyPnl } from '@/lib/analytics';
import { todayStr } from '@/lib/date';
import { fmtSigned } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CardHeading, Money, toneOf } from './primitives';
import { useCurrency } from './CurrencyContext';

interface Props {
  dailyPnlMap: Record<string, DailyPnl>;
  selectedStartDate: string;
  selectedEndDate: string;
  onSelectDay: (date: string) => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function PnlCalendar({
  dailyPnlMap,
  selectedStartDate,
  selectedEndDate,
  onSelectDay,
}: Props) {
  const today = todayStr();
  const currency = useCurrency();
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => {
    const [y, m] = today.split('-').map(Number);
    return { year: y, month: m };
  });

  const monthPrefix = `${cursor.year}-${pad2(cursor.month)}`;

  const monthSummary = useMemo(() => {
    let totalPL = 0;
    let tradingDays = 0;
    let winDays = 0;
    let lossDays = 0;
    for (const [date, item] of Object.entries(dailyPnlMap)) {
      if (!date.startsWith(monthPrefix)) continue;
      tradingDays++;
      totalPL += item.totalPL;
      if (item.totalPL > 0) winDays++;
      else if (item.totalPL < 0) lossDays++;
    }
    return { totalPL, tradingDays, winDays, lossDays };
  }, [dailyPnlMap, monthPrefix]);

  const cells = useMemo(() => {
    const firstDay = new Date(cursor.year, cursor.month - 1, 1);
    const daysInMonth = new Date(cursor.year, cursor.month, 0).getDate();
    // Monday-first offset: Sun(0) -> 6, Mon(1) -> 0 ...
    const leadingBlanks = (firstDay.getDay() + 6) % 7;

    const list: ({ day: number; date: string; data?: DailyPnl } | null)[] = [];
    for (let i = 0; i < leadingBlanks; i++) list.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${monthPrefix}-${pad2(d)}`;
      list.push({ day: d, date, data: dailyPnlMap[date] });
    }
    return list;
  }, [cursor.month, cursor.year, dailyPnlMap, monthPrefix]);

  const shiftMonth = (delta: number) => {
    setCursor((prev) => {
      const dt = new Date(prev.year, prev.month - 1 + delta, 1);
      return { year: dt.getFullYear(), month: dt.getMonth() + 1 };
    });
  };

  const resetCurrentMonth = () => {
    const [y, m] = today.split('-').map(Number);
    setCursor({ year: y, month: m });
  };

  const hintText =
    monthSummary.tradingDays > 0
      ? `${monthPrefix} · 交易 ${monthSummary.tradingDays} 天（${monthSummary.winDays} 赚 / ${monthSummary.lossDays} 亏）· 月度 ${fmtSigned(monthSummary.totalPL, { currency })}`
      : `${monthPrefix} · 本月暂无已平仓记录`;

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Card className="overflow-hidden">
        <CollapsibleTrigger asChild>
          <CardHeader className="cursor-pointer">
            <CardHeading
              title="盈亏日历"
              hint={hintText}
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => shiftMonth(-1)}
                  aria-label="上个月"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="num min-w-[92px] text-center text-sm font-medium">
                  {cursor.year} 年 {pad2(cursor.month)} 月
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => shiftMonth(1)}
                  aria-label="下个月"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs text-muted-foreground"
                  onClick={resetCurrentMonth}
                >
                  本月
                </Button>
              </div>

              <div className="flex items-center gap-4 text-xs">
                <span className="text-muted-foreground">
                  月度净盈亏：
                  <Money
                    value={monthSummary.totalPL}
                    tone={toneOf(monthSummary.totalPL)}
                    signed
                    className="ml-1 font-medium"
                  />
                </span>
                <span className="num text-muted-foreground">
                  胜日 {monthSummary.winDays} / 负日 {monthSummary.lossDays}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-xs text-muted-foreground">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1 font-medium">
                  周{w}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {cells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`empty-${idx}`} className="min-h-[60px] rounded-lg" />;
                }
                const { day, date, data } = cell;
                const isSelected = selectedStartDate === date && selectedEndDate === date;
                const isToday = date === today;
                const pl = data?.totalPL ?? 0;

                return (
                  <button
                    key={date}
                    type="button"
                    disabled={!data}
                    onClick={() => data && onSelectDay(date)}
                    title={
                      data
                        ? `${date}：${data.count} 笔，盈亏 ${fmtSigned(pl, { currency })}（点击筛选当日）`
                        : `${date} 无已平仓交易`
                    }
                    className={cn(
                      'flex min-h-[62px] flex-col justify-between rounded-lg border p-1.5 text-left transition-colors',
                      data ? 'cursor-pointer hover:border-foreground/40' : 'cursor-default opacity-50',
                      data && pl > 0 && 'border-up/30 bg-up/10',
                      data && pl < 0 && 'border-down/30 bg-down/10',
                      data && pl === 0 && 'border-border bg-muted/40',
                      !data && 'border-border/50 bg-transparent',
                      isSelected && 'ring-1 ring-foreground',
                      isToday && !isSelected && 'border-foreground/50'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={cn(
                          'num text-[11px]',
                          isToday ? 'font-semibold text-foreground' : 'text-muted-foreground'
                        )}
                      >
                        {day}
                      </span>
                      {data && (
                        <span className="num text-[10px] text-muted-foreground">{data.count}笔</span>
                      )}
                    </div>
                    {data && (
                      <div
                        className={cn(
                          'num money-value truncate text-sm font-semibold',
                          pl > 0 ? 'text-up' : pl < 0 ? 'text-down' : 'text-money'
                        )}
                      >
                        {fmtSigned(pl, { decimals: Math.abs(pl) >= 100 ? 0 : 2, currency })}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              点击有记录的日期，可直接将统计与下方交易列表筛选至该日
            </p>
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
