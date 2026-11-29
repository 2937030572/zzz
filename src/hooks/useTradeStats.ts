'use client';

import { useMemo, useState } from 'react';
import type { Trade, FundRecord } from '@/lib/schema';
import { todayStr, daysAgoStr } from '@/lib/date';
import {
  calcAccountDrawdown,
  calcAttribution,
  calcDailyPnlMap,
  calcEquitySeries,
  calcSummaryStats,
  calcTradingDrawdown,
  type EquitySeries,
  type MaxDrawdown,
} from '@/lib/analytics';

export interface PeriodStat {
  count: number;
  totalPL: number;
  winRate: number;
}

export type ChartData = EquitySeries;
export type { MaxDrawdown };

export type StreakType = 'win' | 'loss' | 'none';

export interface StreakStats {
  /** 截至最新一笔的连续状态 */
  current: { type: StreakType; length: number };
  maxWin: number;
  maxLoss: number;
}

/** 统计全部派生自 trades / fundRecords */
export function useTradeStats(trades: Trade[], fundRecords: FundRecord[]) {
  const [periodSelections, setPeriodSelections] = useState<number[]>([0, 2, 6, 29]);
  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');

  const dateRangeInvalid = Boolean(
    filterStartDate && filterEndDate && filterStartDate > filterEndDate
  );

  const filteredTrades = useMemo(() => {
    if (!filterStartDate && !filterEndDate) return trades;
    if (dateRangeInvalid) return [];
    return trades.filter((t) => {
      if (filterStartDate && t.date < filterStartDate) return false;
      if (filterEndDate && t.date > filterEndDate) return false;
      return true;
    });
  }, [trades, filterStartDate, filterEndDate, dateRangeInvalid]);

  const filteredStats = useMemo(() => calcSummaryStats(filteredTrades), [filteredTrades]);

  const attribution = useMemo(() => calcAttribution(filteredTrades), [filteredTrades]);

  const dailyPnlMap = useMemo(() => calcDailyPnlMap(trades), [trades]);

  const openTradesCount = useMemo(
    () => trades.reduce((acc, t) => acc + (t.isClosed ? 0 : 1), 0),
    [trades]
  );

  const periodStats = useMemo<PeriodStat[]>(
    () =>
      periodSelections.map((days) => {
        const startStr = daysAgoStr(days);
        const endStr = todayStr();
        let count = 0;
        let totalPL = 0;
        let wins = 0;
        for (const t of trades) {
          if (!t.isClosed) continue;
          if (t.date >= startStr && t.date <= endStr) {
            const pl = Number(t.profitLoss) || 0;
            count++;
            totalPL += pl;
            if (pl > 0) wins++;
          }
        }
        return { count, totalPL, winRate: count > 0 ? Math.round((wins / count) * 100) : 0 };
      }),
    [trades, periodSelections]
  );

  /** 所有写有复盘备注的交易（不再局限于「其他」平仓原因） */
  const otherReasonTrades = useMemo(
    () => trades.filter((t) => t.remark.trim() !== '').slice(0, 20),
    [trades]
  );

  const { totalDeposit, totalWithdraw } = useMemo(() => {
    let deposit = 0;
    let withdraw = 0;
    for (const r of fundRecords) {
      const amt = Number(r.amount) || 0;
      if (r.type === 'deposit') deposit += amt;
      else withdraw += amt;
    }
    return { totalDeposit: deposit, totalWithdraw: withdraw };
  }, [fundRecords]);

  const chartData = useMemo<ChartData | null>(
    () => calcEquitySeries(trades, fundRecords),
    [trades, fundRecords]
  );

  const maxDrawdown = useMemo<MaxDrawdown>(
    () => (chartData ? calcAccountDrawdown(chartData.points) : { percent: 0, amount: 0 }),
    [chartData]
  );

  const tradingDrawdown = useMemo<MaxDrawdown>(
    () => (chartData ? calcTradingDrawdown(chartData.points) : { percent: 0, amount: 0 }),
    [chartData]
  );

  /**
   * 连胜 / 连亏（按开仓时间升序，只统计已平仓）。
   * 打平（盈亏 = 0）视为打断，既不续连胜也不续连亏——这是最严格的口径。
   */
  const streaks = useMemo<StreakStats>(() => {
    const closed = filteredTrades.filter((t) => t.isClosed);
    const sorted = [...closed].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.openTime ?? '') < (b.openTime ?? '') ? -1 : 1;
    });

    let currentType: StreakType = 'none';
    let currentLength = 0;
    let maxWin = 0;
    let maxLoss = 0;

    for (const t of sorted) {
      const pl = Number(t.profitLoss) || 0;
      const type: StreakType = pl > 0 ? 'win' : pl < 0 ? 'loss' : 'none';

      if (type === 'none') {
        currentType = 'none';
        currentLength = 0;
        continue;
      }

      currentLength = type === currentType ? currentLength + 1 : 1;
      currentType = type;
      if (type === 'win') maxWin = Math.max(maxWin, currentLength);
      else maxLoss = Math.max(maxLoss, currentLength);
    }

    return {
      current: { type: currentType, length: currentLength },
      maxWin,
      maxLoss,
    };
  }, [filteredTrades]);

  return {
    periodSelections,
    setPeriodSelections,
    filterStartDate,
    setFilterStartDate,
    filterEndDate,
    setFilterEndDate,
    dateRangeInvalid,
    filteredTrades,
    filteredStats,
    attribution,
    dailyPnlMap,
    openTradesCount,
    periodStats,
    otherReasonTrades,
    totalDeposit,
    totalWithdraw,
    chartData,
    maxDrawdown,
    tradingDrawdown,
    streaks,
  };
}
