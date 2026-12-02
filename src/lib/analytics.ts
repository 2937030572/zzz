import type { Currency, FundRecord, Trade } from './schema';
import type { RiskGuardConfig } from './quickOptions';
import {
  DISCIPLINE_TAG_OPTIONS,
  EMOTION_OPTIONS,
  EXECUTION_MAX,
  EXECUTION_MIN,
  clampExecutionScore,
  disciplineLabel,
  emotionLabel,
  executionLabel,
  parseDisciplineTags,
  parseEmotion,
} from './review';
import { TRADE_LEVELS, parseStrategyLevel } from './tradeLevel';
import { fmtSigned } from './format';

export interface SummaryStats {
  tradeCount: number;
  winTotal: number;
  winCount: number;
  lossTotal: number;
  lossCount: number;
  total: number;
  winRate: number;
  /** 盈亏比 = 平均每笔盈利 / 平均每笔亏损；无亏损时为 Infinity，无数据时为 NaN */
  profitRatio: number;
  /** 盈利因子 = 总盈利 / 总亏损绝对值；无亏损时为 NaN */
  profitFactor: number;
  /** 期望值 = 胜率×平均盈利 − 亏损率×平均亏损 */
  expectancy: number;
  avgPL: number;
  /** 累计手续费（只统计已录入交易） */
  totalFee: number;
  /** 填有计划风险 1R 的已平仓交易数 */
  rTradeCount: number;
  /** 累计 R 倍数 */
  totalR: number;
  /** 平均 R 倍数（无 1R 记录时为 NaN） */
  avgR: number;
}

export interface AttributionRow {
  key: string;
  label: string;
  good?: boolean;
  count: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  totalPL: number;
  avgPL: number;
  profitFactor: number;
}

export interface AttributionStats {
  byDiscipline: AttributionRow[];
  byLevel: AttributionRow[];
  byEmotion: AttributionRow[];
  byExecution: AttributionRow[];
  bySymbol: AttributionRow[];
  byDirection: AttributionRow[];
  bySession: AttributionRow[];
}

export interface EquityPoint {
  date: string;
  fullDate: string;
  balance: number;
  cumulativePL: number;
  dailyPL: number;
}

export interface EquitySeries {
  points: EquityPoint[];
  totalDep: number;
  totalWit: number;
  totalPL: number;
  returnRate: string;
}

export interface MaxDrawdown {
  percent: number;
  amount: number;
}

export interface DailyPnl {
  date: string;
  totalPL: number;
  count: number;
  winCount: number;
  lossCount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 汇总统计（只统计已平仓交易） */
export function calcSummaryStats(trades: Trade[]): SummaryStats {
  let tradeCount = 0;
  let winTotal = 0;
  let winCount = 0;
  let lossTotal = 0;
  let lossCount = 0;
  let totalFee = 0;
  let rTradeCount = 0;
  let totalR = 0;

  for (const t of trades) {
    totalFee += Number(t.fee) || 0;
    if (!t.isClosed) continue;
    const pl = Number(t.profitLoss) || 0;
    const risk = Number(t.plannedRisk) || 0;
    tradeCount++;
    if (risk > 0) {
      rTradeCount++;
      totalR += pl / risk;
    }
    if (pl > 0) {
      winTotal += pl;
      winCount++;
    } else if (pl < 0) {
      lossTotal += pl;
      lossCount++;
    }
  }

  const total = winTotal + lossTotal;
  const avgWin = winCount > 0 ? winTotal / winCount : 0;
  const avgLoss = lossCount > 0 ? Math.abs(lossTotal) / lossCount : 0;
  const profitRatio =
    avgLoss > 0 ? avgWin / avgLoss : winCount > 0 ? Number.POSITIVE_INFINITY : Number.NaN;
  const profitFactor =
    lossTotal < 0
      ? winTotal / Math.abs(lossTotal)
      : winTotal > 0
        ? Number.POSITIVE_INFINITY
        : Number.NaN;

  const winRateRatio = tradeCount > 0 ? winCount / tradeCount : 0;
  const lossRateRatio = tradeCount > 0 ? lossCount / tradeCount : 0;
  const expectancy =
    tradeCount > 0 ? winRateRatio * avgWin - lossRateRatio * avgLoss : Number.NaN;

  return {
    tradeCount,
    winTotal: round2(winTotal),
    winCount,
    lossTotal: round2(lossTotal),
    lossCount,
    total: round2(total),
    winRate: tradeCount > 0 ? Math.round((winCount / tradeCount) * 100) : 0,
    profitRatio,
    profitFactor,
    expectancy,
    avgPL: tradeCount > 0 ? round2(total / tradeCount) : 0,
    totalFee: round2(totalFee),
    rTradeCount,
    totalR: round2(totalR),
    avgR: rTradeCount > 0 ? round2(totalR / rTradeCount) : Number.NaN,
  };
}

interface BucketAcc {
  key: string;
  label: string;
  good?: boolean;
  count: number;
  winCount: number;
  lossCount: number;
  winTotal: number;
  lossTotal: number;
  totalPL: number;
}

function addToBucket(
  map: Map<string, BucketAcc>,
  key: string,
  label: string,
  pl: number,
  good?: boolean
) {
  let acc = map.get(key);
  if (!acc) {
    acc = { key, label, good, count: 0, winCount: 0, lossCount: 0, winTotal: 0, lossTotal: 0, totalPL: 0 };
    map.set(key, acc);
  }
  acc.count++;
  acc.totalPL += pl;
  if (pl > 0) {
    acc.winCount++;
    acc.winTotal += pl;
  } else if (pl < 0) {
    acc.lossCount++;
    acc.lossTotal += pl;
  }
}

function finalizeBucket(acc: BucketAcc): AttributionRow {
  return {
    key: acc.key,
    label: acc.label,
    good: acc.good,
    count: acc.count,
    winCount: acc.winCount,
    lossCount: acc.lossCount,
    winRate: acc.count > 0 ? Math.round((acc.winCount / acc.count) * 100) : 0,
    totalPL: round2(acc.totalPL),
    avgPL: acc.count > 0 ? round2(acc.totalPL / acc.count) : 0,
    profitFactor:
      acc.lossTotal < 0
        ? acc.winTotal / Math.abs(acc.lossTotal)
        : acc.winTotal > 0
          ? Number.POSITIVE_INFINITY
          : Number.NaN,
  };
}

function sessionOf(openTime: string): { key: string; label: string } {
  const match = /^([01]\d|2[0-3]):[0-5]\d/.exec((openTime ?? '').trim());
  if (!match) return { key: 'unknown', label: '未填时间' };
  const hour = Number(match[1]);
  if (hour < 8) return { key: '00-08', label: '00:00–08:00 凌晨' };
  if (hour < 12) return { key: '08-12', label: '08:00–12:00 早盘' };
  if (hour < 16) return { key: '12-16', label: '12:00–16:00 午盘' };
  if (hour < 20) return { key: '16-20', label: '16:00–20:00 欧盘' };
  return { key: '20-24', label: '20:00–24:00 美盘' };
}

const SESSION_ORDER = ['00-08', '08-12', '12-16', '16-20', '20-24', 'unknown'];

/** 多维度复盘归因统计（只统计已平仓交易） */
export function calcAttribution(trades: Trade[]): AttributionStats {
  const disciplineMap = new Map<string, BucketAcc>();
  const levelMap = new Map<string, BucketAcc>();
  const emotionMap = new Map<string, BucketAcc>();
  const executionMap = new Map<string, BucketAcc>();
  const symbolMap = new Map<string, BucketAcc>();
  const directionMap = new Map<string, BucketAcc>();
  const sessionMap = new Map<string, BucketAcc>();

  const goodTagSet = new Set(
    DISCIPLINE_TAG_OPTIONS.filter((o) => o.good).map((o) => o.value)
  );

  for (const t of trades) {
    if (!t.isClosed) continue;
    const pl = Number(t.profitLoss) || 0;

    // 1. 纪律标签（多选，每命中一个标签计入对应桶）
    const tags = parseDisciplineTags(t.disciplineTags);
    for (const tag of tags) {
      addToBucket(disciplineMap, tag, disciplineLabel(tag), pl, goodTagSet.has(tag));
    }

    // 2. 策略分级
    const lvl = parseStrategyLevel(t.strategy);
    const lvlKey = lvl ?? 'ungraded';
    const lvlLabel = lvl ?? '其他 / 未分级';
    addToBucket(levelMap, lvlKey, lvlLabel, pl);

    // 3. 情绪
    const emotion = parseEmotion(t.emotion);
    const emoKey = emotion || 'unset';
    addToBucket(emotionMap, emoKey, emotionLabel(emotion), pl);

    // 4. 执行度
    const score = clampExecutionScore(t.executionScore);
    addToBucket(executionMap, String(score), executionLabel(score), pl);

    // 5. 品种
    const sym = t.symbol.trim() || '未命名';
    addToBucket(symbolMap, sym, sym, pl);

    // 6. 方向
    const dir = t.direction.trim() || '未指定';
    addToBucket(directionMap, dir, dir, pl);

    // 7. 时段
    const ses = sessionOf(t.openTime);
    addToBucket(sessionMap, ses.key, ses.label, pl);
  }

  // 纪律标签：优先按累计盈亏升序（把最亏钱的坏习惯排在最前面），正向标签排后或清晰标记
  const byDiscipline = Array.from(disciplineMap.values())
    .map(finalizeBucket)
    .sort((a, b) => a.totalPL - b.totalPL);

  // 策略分级：固定按 A+ -> C -> 未分级 顺序
  const levelOrder: string[] = [...TRADE_LEVELS, 'ungraded'];
  const byLevel = levelOrder
    .map((k) => levelMap.get(k))
    .filter((x): x is BucketAcc => Boolean(x))
    .map(finalizeBucket);

  // 情绪：系统定义顺序 + 未记录放最后
  const emotionOrder = [...EMOTION_OPTIONS.map((o) => o.value), 'unset'];
  const byEmotion = emotionOrder
    .map((k) => emotionMap.get(k))
    .filter((x): x is BucketAcc => Boolean(x))
    .map(finalizeBucket);

  // 执行度：5 -> 1 -> 未评分
  const execOrder = [
    ...Array.from({ length: EXECUTION_MAX }, (_, i) => String(EXECUTION_MAX - i + EXECUTION_MIN - 1)),
    '0',
  ];
  const byExecution = execOrder
    .map((k) => executionMap.get(k))
    .filter((x): x is BucketAcc => Boolean(x))
    .map(finalizeBucket);

  // 品种：按绝对盈亏贡献或净盈亏降序
  const bySymbol = Array.from(symbolMap.values())
    .map(finalizeBucket)
    .sort((a, b) => b.totalPL - a.totalPL);

  const byDirection = Array.from(directionMap.values())
    .map(finalizeBucket)
    .sort((a, b) => b.totalPL - a.totalPL);

  const bySession = SESSION_ORDER.map((k) => sessionMap.get(k))
    .filter((x): x is BucketAcc => Boolean(x))
    .map(finalizeBucket);

  return {
    byDiscipline,
    byLevel,
    byEmotion,
    byExecution,
    bySymbol,
    byDirection,
    bySession,
  };
}

/** 逐日资金曲线：同时生成「账户余额」与「纯交易累计盈亏」两条序列 */
export function calcEquitySeries(trades: Trade[], fundRecords: FundRecord[]): EquitySeries | null {
  if (trades.length === 0 && fundRecords.length === 0) return null;

  const dayMap = new Map<string, { dep: number; wit: number; pl: number }>();
  const getOrCreate = (d: string) => {
    let v = dayMap.get(d);
    if (!v) {
      v = { dep: 0, wit: 0, pl: 0 };
      dayMap.set(d, v);
    }
    return v;
  };

  for (const r of fundRecords) {
    const acc = getOrCreate(r.date);
    if (r.type === 'deposit') acc.dep += Number(r.amount) || 0;
    else acc.wit += Number(r.amount) || 0;
  }
  for (const t of trades) {
    if (!t.isClosed) continue;
    getOrCreate(t.date).pl += Number(t.profitLoss) || 0;
  }

  if (dayMap.size === 0) return null;

  const sortedDates = Array.from(dayMap.keys()).sort();
  let cumDep = 0;
  let cumWit = 0;
  let cumPL = 0;
  const points: EquityPoint[] = sortedDates.map((date) => {
    const { dep, wit, pl } = dayMap.get(date)!;
    cumDep += dep;
    cumWit += wit;
    cumPL += pl;
    return {
      date: date.slice(5),
      fullDate: date,
      balance: round2(cumDep - cumWit + cumPL),
      cumulativePL: round2(cumPL),
      dailyPL: round2(pl),
    };
  });

  const netDep = cumDep - cumWit;
  const base = netDep > 0 ? netDep : cumDep;
  const returnRate = base > 0 ? ((cumPL / base) * 100).toFixed(2) : '0.00';

  return {
    points,
    totalDep: round2(cumDep),
    totalWit: round2(cumWit),
    totalPL: round2(cumPL),
    returnRate,
  };
}

/** 账户资金曲线最大回撤（受出入金影响） */
export function calcAccountDrawdown(points: EquityPoint[]): MaxDrawdown {
  if (points.length === 0) return { percent: 0, amount: 0 };

  let peak = Number.NEGATIVE_INFINITY;
  let worstPercent = 0;
  let worstAmount = 0;

  for (const p of points) {
    if (p.balance > peak) peak = p.balance;
    if (peak <= 0) continue;
    const drop = peak - p.balance;
    if (drop <= 0) continue;
    const percent = (drop / peak) * 100;
    if (percent > worstPercent) {
      worstPercent = percent;
      worstAmount = drop;
    }
  }

  return {
    percent: worstPercent > 0 ? -worstPercent : 0,
    amount: round2(worstAmount),
  };
}

/**
 * 纯交易最大回撤（剥离出入金干扰）：
 * 追踪累计盈亏曲线从历史峰值回落的最大金额；
 * 回撤百分比以「峰值当日对应净资本（当期净投入 + 峰值累计盈亏）」为分母。
 */
export function calcTradingDrawdown(points: EquityPoint[]): MaxDrawdown {
  if (points.length === 0) return { percent: 0, amount: 0 };

  let peakPL = 0; // 起点 0 视为初始未亏损基准
  let peakCapital = 0;
  let worstAmount = 0;
  let worstPercent = 0;

  for (const p of points) {
    const netDep = p.balance - p.cumulativePL;
    if (p.cumulativePL >= peakPL) {
      peakPL = p.cumulativePL;
      peakCapital = Math.max(netDep + peakPL, p.balance);
    }
    const drop = peakPL - p.cumulativePL;
    if (drop > worstAmount) {
      worstAmount = drop;
      const denom = peakCapital > 0 ? peakCapital : netDep > 0 ? netDep : 0;
      worstPercent = denom > 0 ? (drop / denom) * 100 : 0;
    }
  }

  return {
    percent: worstPercent > 0 ? -worstPercent : 0,
    amount: round2(worstAmount),
  };
}

/** 按日期聚合每日已平仓盈亏，供盈亏日历使用 */
export function calcDailyPnlMap(trades: Trade[]): Record<string, DailyPnl> {
  const map: Record<string, DailyPnl> = {};
  for (const t of trades) {
    if (!t.isClosed || !t.date) continue;
    const pl = Number(t.profitLoss) || 0;
    let entry = map[t.date];
    if (!entry) {
      entry = { date: t.date, totalPL: 0, count: 0, winCount: 0, lossCount: 0 };
      map[t.date] = entry;
    }
    entry.totalPL = round2(entry.totalPL + pl);
    entry.count++;
    if (pl > 0) entry.winCount++;
    else if (pl < 0) entry.lossCount++;
  }
  return map;
}

export interface RiskGuardAlert {
  kind: 'daily_loss' | 'daily_trades' | 'loss_streak';
  title: string;
  detail: string;
}

export interface RiskGuardStatus {
  triggered: boolean;
  alerts: RiskGuardAlert[];
  todayPL: number;
  todayCount: number;
  currentLossStreak: number;
}

/** 评估每日风控护栏是否触发 */
export function evaluateRiskGuard(
  trades: Trade[],
  config: RiskGuardConfig,
  today: string,
  currency: Currency = 'USD'
): RiskGuardStatus {
  let todayPL = 0;
  let todayCount = 0;

  for (const t of trades) {
    if (t.date !== today) continue;
    todayCount++;
    if (t.isClosed) todayPL += Number(t.profitLoss) || 0;
  }
  todayPL = round2(todayPL);
  const dailyMaxLoss = config.dailyMaxLossByCurrency?.[currency] ?? config.dailyMaxLoss;

  // 计算截至最新一笔的连续亏损数
  const closedSorted = trades
    .filter((t) => t.isClosed)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.openTime ?? '') < (b.openTime ?? '') ? -1 : 1;
    });

  let currentLossStreak = 0;
  for (const t of closedSorted) {
    const pl = Number(t.profitLoss) || 0;
    if (pl < 0) currentLossStreak++;
    else currentLossStreak = 0;
  }

  const alerts: RiskGuardAlert[] = [];
  if (config.enabled) {
    if (dailyMaxLoss > 0 && todayPL <= -dailyMaxLoss) {
      alerts.push({
        kind: 'daily_loss',
        title: '今日亏损已达上限',
        detail: `今日盈亏 ${fmtSigned(todayPL, { currency })}（限额 ${fmtSigned(-dailyMaxLoss, { currency })}），建议停止今日开仓并复盘`,
      });
    }
    if (config.dailyMaxTrades > 0 && todayCount >= config.dailyMaxTrades) {
      alerts.push({
        kind: 'daily_trades',
        title: '今日交易笔数已达上限',
        detail: `今日已开仓 ${todayCount} 笔（上限 ${config.dailyMaxTrades} 笔），谨防过度交易`,
      });
    }
    if (config.maxLossStreak > 0 && currentLossStreak >= config.maxLossStreak) {
      alerts.push({
        kind: 'loss_streak',
        title: `已连续亏损 ${currentLossStreak} 笔`,
        detail: `触及连亏 ${config.maxLossStreak} 笔熔断阈值，建议先离开盘面冷静后再决策`,
      });
    }
  }

  return {
    triggered: alerts.length > 0,
    alerts,
    todayPL,
    todayCount,
    currentLossStreak,
  };
}
