'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { PeriodStat, MaxDrawdown, StreakStats } from '@/hooks/useTradeStats';
import type { AttributionRow, AttributionStats, SummaryStats } from '@/lib/analytics';
import type { TradeFilters } from '@/hooks/useTradeBrowser';
import { cn } from '@/lib/utils';
import { CardHeading, Money, SectionLabel, Stat, toneOf } from './primitives';

const PERIOD_GROUPS: { days: number; label: string }[][] = [
  [
    { days: 0, label: '今天' },
    { days: 2, label: '3天' },
    { days: 4, label: '5天' },
  ],
  [
    { days: 2, label: '3天' },
    { days: 6, label: '7天' },
    { days: 9, label: '10天' },
    { days: 14, label: '15天' },
  ],
  [
    { days: 6, label: '1周' },
    { days: 13, label: '2周' },
    { days: 20, label: '3周' },
    { days: 27, label: '4周' },
  ],
  [
    { days: 29, label: '1月' },
    { days: 59, label: '2月' },
    { days: 89, label: '3月' },
  ],
];

const QUICK_RANGES: { key: string; label: string; days: number }[] = [
  { key: '1w', label: '近一周', days: 7 },
  { key: '1m', label: '近一月', days: 30 },
  { key: '3m', label: '近三月', days: 90 },
  { key: '1y', label: '近一年', days: 365 },
];

type AttributionTab =
  | 'discipline'
  | 'level'
  | 'emotion'
  | 'execution'
  | 'symbol'
  | 'direction'
  | 'session';

const ATTRIBUTION_TABS: { id: AttributionTab; label: string; hint: string }[] = [
  { id: 'discipline', label: '纪律标签', hint: '按累计盈亏由亏到赚排序，快速定位最费钱的坏习惯' },
  { id: 'level', label: '策略分级', hint: '验证 A+ 到 C 级信号是否真的带来更好胜率与盈亏' },
  { id: 'emotion', label: '情绪状态', hint: '对比不同情绪下的决策质量与均笔盈亏' },
  { id: 'execution', label: '执行度', hint: '1–5 分执行评分与实际收益的正相关性' },
  { id: 'symbol', label: '品种', hint: '找出最擅长的交易标的与持续失血标的' },
  { id: 'direction', label: '方向', hint: '对比做多 / 做空等不同方向的胜率差异' },
  { id: 'session', label: '开仓时段', hint: '按开仓时间分组，观察各时段交易表现' },
];

interface Props {
  periodSelections: number[];
  setPeriodSelections: (next: number[]) => void;
  periodStats: PeriodStat[];
  filterStartDate: string;
  filterEndDate: string;
  setFilterStartDate: (v: string) => void;
  setFilterEndDate: (v: string) => void;
  dateRangeInvalid: boolean;
  onQuickRange: (days: number) => void;
  onSyncDatesToTable?: () => void;
  onDrillDown?: (patch: Partial<TradeFilters>) => void;
  stats: SummaryStats;
  attribution: AttributionStats;
  tradeCount: number;
  maxDrawdown: MaxDrawdown;
  tradingDrawdown: MaxDrawdown;
  streaks: StreakStats;
}

export function StatsPanel({
  periodSelections,
  setPeriodSelections,
  periodStats,
  filterStartDate,
  filterEndDate,
  setFilterStartDate,
  setFilterEndDate,
  dateRangeInvalid,
  onQuickRange,
  onSyncDatesToTable,
  onDrillDown,
  stats,
  attribution,
  tradeCount,
  maxDrawdown,
  tradingDrawdown,
  streaks,
}: Props) {
  const [attrTab, setAttrTab] = useState<AttributionTab>('discipline');

  const { type: curType, length: curLength } = streaks.current;
  const curText = curLength > 0 ? `${curLength} 连${curType === 'win' ? '胜' : '亏'}` : '—';
  const curTone = curType === 'win' ? 'up' : curType === 'loss' ? 'down' : 'neutral';

  const rowsByTab: Record<AttributionTab, AttributionRow[]> = {
    discipline: attribution.byDiscipline,
    level: attribution.byLevel,
    emotion: attribution.byEmotion,
    execution: attribution.byExecution,
    symbol: attribution.bySymbol,
    direction: attribution.byDirection,
    session: attribution.bySession,
  };
  const currentRows = rowsByTab[attrTab];
  const activeTabMeta = ATTRIBUTION_TABS.find((t) => t.id === attrTab)!;

  const canDrillDown = (row: AttributionRow): boolean => {
    if (!onDrillDown) return false;
    if (attrTab === 'discipline') return true;
    if (attrTab === 'level') return true;
    if (attrTab === 'emotion' && row.key !== 'unset') return true;
    if (attrTab === 'symbol' && row.key !== '未命名') return true;
    if (attrTab === 'direction' && row.key !== '未指定') return true;
    return false;
  };

  const handleRowDrillDown = (row: AttributionRow) => {
    if (!onDrillDown) return;
    const datePatch =
      !dateRangeInvalid && (filterStartDate || filterEndDate)
        ? { startDate: filterStartDate, endDate: filterEndDate }
        : {};
    if (attrTab === 'discipline') {
      onDrillDown({ ...datePatch, status: 'closed', disciplineTag: row.key });
    } else if (attrTab === 'level') {
      onDrillDown({ ...datePatch, status: 'closed', level: row.key });
    } else if (attrTab === 'emotion' && row.key !== 'unset') {
      onDrillDown({ ...datePatch, status: 'closed', emotion: row.key });
    } else if (attrTab === 'symbol' && row.key !== '未命名') {
      onDrillDown({ ...datePatch, keyword: row.key });
    } else if (attrTab === 'direction' && row.key !== '未指定') {
      onDrillDown({ ...datePatch, direction: row.key });
    }
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardHeading title="交易统计与复盘归因" hint="仅统计当前账户，按开仓日期筛选区间表现" />
      </CardHeader>

      <CardContent className="space-y-6">
        {/* 时间段卡片 */}
        <div>
          <SectionLabel className="mb-2">区间表现</SectionLabel>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {periodSelections.map((days, index) => {
              const options = PERIOD_GROUPS[index];
              const statsForPeriod = periodStats[index] ?? { count: 0, totalPL: 0, winRate: 0 };
              return (
                <div key={index} className="rounded-lg border border-border px-3 py-2.5">
                  <Select
                    value={String(days)}
                    onValueChange={(value) => {
                      const next = [...periodSelections];
                      next[index] = Number(value);
                      setPeriodSelections(next);
                    }}
                  >
                    <SelectTrigger className="h-7 w-full justify-center border-0 bg-transparent p-0 text-sm font-medium shadow-none focus:ring-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {options.map((o) => (
                        <SelectItem key={o.days} value={String(o.days)}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="mt-2 space-y-1 border-t border-border pt-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">笔数</span>
                      <span className="num">{statsForPeriod.count}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">盈亏</span>
                      <Money
                        value={statsForPeriod.totalPL}
                        tone={toneOf(statsForPeriod.totalPL)}
                        signed
                        className="text-xs"
                      />
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">胜率</span>
                      <span className="num">{statsForPeriod.winRate}%</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 日期筛选 */}
        <div className="space-y-3 border-t border-border pt-5">
          <SectionLabel>日期筛选</SectionLabel>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="filter-start" className="text-xs text-muted-foreground">
                开始日期
              </Label>
              <Input
                id="filter-start"
                type="date"
                value={filterStartDate}
                onChange={(e) => setFilterStartDate(e.target.value)}
                className="num"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="filter-end" className="text-xs text-muted-foreground">
                结束日期
              </Label>
              <Input
                id="filter-end"
                type="date"
                value={filterEndDate}
                onChange={(e) => setFilterEndDate(e.target.value)}
                className="num"
              />
            </div>
          </div>
          {dateRangeInvalid && (
            <p className="text-xs text-down">开始日期不能晚于结束日期，已按空结果处理</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {QUICK_RANGES.map((r) => (
              <Button
                key={r.key}
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => onQuickRange(r.days)}
              >
                {r.label}
              </Button>
            ))}
            {(filterStartDate || filterEndDate) && (
              <>
                {onSyncDatesToTable && !dateRangeInvalid && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={onSyncDatesToTable}
                  >
                    同步筛选下方列表
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs text-muted-foreground"
                  onClick={() => {
                    setFilterStartDate('');
                    setFilterEndDate('');
                  }}
                >
                  清除
                </Button>
              </>
            )}
          </div>
        </div>

        {/* 盈亏统计 */}
        <div className="space-y-3 border-t border-border pt-5">
          <SectionLabel>筛选结果</SectionLabel>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="盈利金额" value={stats.winTotal} tone="up" signed />
            <Stat label="盈利笔数" value={stats.winCount} format="int" />
            <Stat label="亏损金额" value={stats.lossTotal} tone="down" signed />
            <Stat label="亏损笔数" value={stats.lossCount} format="int" />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="净盈亏" value={stats.total} tone={toneOf(stats.total)} signed />
            <Stat
              label="已平仓 / 总笔数"
              value={`${stats.tradeCount} / ${tradeCount}`}
              format="text"
            />
            <Stat label="胜率" value={stats.winRate} format="percent" />
            <Stat
              label="盈亏比"
              value={stats.profitRatio}
              format="ratio"
              tone={
                Number.isFinite(stats.profitRatio)
                  ? stats.profitRatio >= 1
                    ? 'up'
                    : 'down'
                  : 'neutral'
              }
            />
            <Stat
              label="盈利因子"
              value={stats.profitFactor}
              format="ratio"
              hint="总盈利 ÷ 总亏损"
              tone={
                Number.isFinite(stats.profitFactor)
                  ? stats.profitFactor >= 1
                    ? 'up'
                    : 'down'
                  : 'neutral'
              }
            />
            <Stat
              label="期望值"
              value={stats.expectancy}
              tone={toneOf(stats.expectancy)}
              signed
              hint="每笔期望收益"
            />
          </div>
          {(stats.rTradeCount > 0 || stats.totalFee > 0) && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {stats.rTradeCount > 0 && (
                <Stat
                  label="平均 R 倍数"
                  value={
                    Number.isFinite(stats.avgR)
                      ? `${stats.avgR >= 0 ? '+' : ''}${stats.avgR.toFixed(2)}R`
                      : '-'
                  }
                  format="text"
                  tone={Number.isFinite(stats.avgR) ? toneOf(stats.avgR) : 'neutral'}
                  hint={`累计 ${stats.totalR >= 0 ? '+' : ''}${stats.totalR.toFixed(2)}R · ${stats.rTradeCount} 笔含 1R`}
                />
              )}
              {stats.totalFee > 0 && (
                <Stat
                  label="累计手续费"
                  value={stats.totalFee}
                  hint="已记录交易成本"
                />
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            盈亏比 = 平均每笔盈利 ÷ 平均每笔亏损；盈利因子 = 总盈利 ÷ 总亏损（&gt;1.5 较健康）；期望值 = 每笔平均期望收益
          </p>
        </div>

        {/* 风险与连胜 */}
        <div className="space-y-3 border-t border-border pt-5">
          <SectionLabel>风险与连胜</SectionLabel>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Stat
              label="纯交易回撤"
              value={tradingDrawdown.percent}
              format="percent1"
              tone={tradingDrawdown.percent < 0 ? 'down' : 'neutral'}
              hint={
                tradingDrawdown.amount > 0
                  ? (
                    <span>净盈亏回撤 <Money value={tradingDrawdown.amount} className="text-sm" /></span>
                  )
                  : '无回撤'
              }
            />
            <Stat
              label="账户曲线回撤"
              value={maxDrawdown.percent}
              format="percent1"
              tone={maxDrawdown.percent < 0 ? 'down' : 'neutral'}
              hint={
                maxDrawdown.amount > 0
                  ? <span>含出入金 <Money value={maxDrawdown.amount} className="text-sm" /></span>
                  : undefined
              }
            />
            <Stat label="当前连胜/连亏" value={curText} format="text" tone={curTone} />
            <Stat label="最长连胜" value={streaks.maxWin} format="int" tone="up" />
            <Stat label="最长连亏" value={streaks.maxLoss} format="int" tone="down" />
          </div>
          <p className="text-xs text-muted-foreground">
            纯交易回撤按累计盈亏峰值回落计算（不受出金影响）；连胜连亏只统计已平仓交易，打平视为打断
          </p>
        </div>

        {/* 复盘归因分析 */}
        <div className="space-y-3 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionLabel>复盘归因分析</SectionLabel>
            <span className="text-xs text-muted-foreground">{activeTabMeta.hint}</span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ATTRIBUTION_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAttrTab(tab.id)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs transition-colors',
                  attrTab === tab.id
                    ? 'border-foreground/40 bg-foreground/5 font-medium text-foreground'
                    : 'border-border text-muted-foreground hover:text-foreground'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {currentRows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
              当前筛选范围内暂无该维度的已平仓数据
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">维度项</th>
                    <th className="px-3 py-2 text-right font-medium">笔数（胜/负）</th>
                    <th className="px-3 py-2 text-right font-medium">胜率</th>
                    <th className="px-3 py-2 text-right font-medium">均笔盈亏</th>
                    <th className="px-3 py-2 text-right font-medium">累计盈亏</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {currentRows.map((row) => {
                    const clickable = canDrillDown(row);
                    return (
                      <tr
                        key={row.key}
                        onClick={() => clickable && handleRowDrillDown(row)}
                        title={clickable ? '点击在下方交易列表中查看对应记录' : undefined}
                        className={cn(
                          'transition-colors',
                          clickable ? 'cursor-pointer hover:bg-muted/50' : ''
                        )}
                      >
                        <td className="px-3 py-2 font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            {row.label}
                            {row.good && (
                              <span className="rounded border border-up/30 bg-up/10 px-1 py-0.5 text-[10px] font-normal text-up">
                                正向
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="num px-3 py-2 text-right text-muted-foreground">
                          {row.count}（{row.winCount}/{row.lossCount}）
                        </td>
                        <td className="num px-3 py-2 text-right">{row.winRate}%</td>
                        <td className="px-3 py-2 text-right">
                          <Money value={row.avgPL} tone={toneOf(row.avgPL)} signed className="text-base" />
                        </td>
                        <td className="px-3 py-2 text-right font-medium">
                          <Money
                            value={row.totalPL}
                            tone={toneOf(row.totalPL)}
                            signed
                            className="text-xs"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
