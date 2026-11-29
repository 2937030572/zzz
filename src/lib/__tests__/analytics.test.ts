import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcAccountDrawdown,
  calcAttribution,
  calcDailyPnlMap,
  calcEquitySeries,
  calcSummaryStats,
  calcTradingDrawdown,
  evaluateRiskGuard,
} from '../analytics';
import { buildMarkdownReviewReport, buildTradesCsv } from '../exportReport';
import { parseImportContent } from '../importTrades';
import { normalizeQuickOptions } from '../quickOptions';
import { parseStrategyLevel } from '../tradeLevel';
import type { FundRecord, Trade } from '../schema';

function makeTrade(overrides: Partial<Trade> = {}): Trade {
  return {
    id: 't1',
    symbol: 'ETH2000C',
    strategy: 'A-/底背离/4h+收缩/未粘合',
    direction: '做多',
    position: 20,
    openAmount: 200,
    openTime: '09:30',
    closeReason: 'profit',
    remark: '',
    profitLoss: 100,
    date: '2026-10-01',
    isClosed: true,
    accountId: 1,
    source: 'manual',
    isReadOnly: false,
    executionScore: 4,
    disciplineTags: ['plan_followed'],
    emotion: 'calm',
    plannedRisk: 0,
    fee: 0,
    chartUrl: '',
    ...overrides,
  };
}

describe('parseStrategyLevel', () => {
  it('parses new, legacy, and ungraded strategy formats', () => {
    assert.equal(parseStrategyLevel('A+/底背离/4h+收缩/粘合/三角'), 'A+');
    assert.equal(parseStrategyLevel('A-/底背离/4h+收缩/未粘合'), 'A-');
    assert.equal(parseStrategyLevel('A-级 - 底背离 / 4h+收缩 / 未粘合 / 无形态'), 'A-');
    assert.equal(parseStrategyLevel('B级 - 顶背离 / 2h收缩 / 粘合 / 无形态'), 'B');
    assert.equal(parseStrategyLevel('B'), 'B');
    assert.equal(parseStrategyLevel('空头趋势，boll破位'), null);
    assert.equal(parseStrategyLevel(''), null);
  });
});

describe('calcSummaryStats', () => {
  it('ignores open trades and computes winRate, profitRatio, profitFactor and expectancy', () => {
    const trades: Trade[] = [
      makeTrade({ id: '1', profitLoss: 150, isClosed: true }),
      makeTrade({ id: '2', profitLoss: -50, isClosed: true }),
      makeTrade({ id: '3', profitLoss: 999, isClosed: false }),
    ];
    const stats = calcSummaryStats(trades);
    assert.equal(stats.tradeCount, 2);
    assert.equal(stats.winCount, 1);
    assert.equal(stats.lossCount, 1);
    assert.equal(stats.total, 100);
    assert.equal(stats.winRate, 50);
    assert.equal(stats.profitRatio, 3);
    assert.equal(stats.profitFactor, 3);
    assert.equal(stats.expectancy, 50);
  });
});

describe('calcEquitySeries & drawdowns', () => {
  it('isolates pure trading drawdown from withdrawals', () => {
    const funds: FundRecord[] = [
      { id: 'f1', type: 'deposit', amount: 1000, date: '2026-10-01', accountId: 1 },
      { id: 'f2', type: 'withdraw', amount: 500, date: '2026-10-03', accountId: 1 },
    ];
    const trades: Trade[] = [
      makeTrade({ id: 't1', date: '2026-10-02', profitLoss: 200 }),
      makeTrade({ id: 't2', date: '2026-10-03', profitLoss: 100 }),
    ];

    const series = calcEquitySeries(trades, funds);
    assert.ok(series);
    assert.equal(series.points.length, 3);
    assert.equal(series.points[2].balance, 800);
    assert.equal(series.points[2].cumulativePL, 300);

    const accDd = calcAccountDrawdown(series.points);
    const tradeDd = calcTradingDrawdown(series.points);
    assert.ok(accDd.amount > 0);
    assert.equal(tradeDd.amount, 0);
    assert.equal(tradeDd.percent, 0);
  });
});

describe('calcAttribution & calcDailyPnlMap', () => {
  it('groups by discipline, level, emotion, execution, symbol, direction and session', () => {
    const trades: Trade[] = [
      makeTrade({
        id: '1',
        date: '2026-10-01',
        openTime: '09:30',
        symbol: 'ETH',
        strategy: 'A+/底背离',
        profitLoss: 120,
        disciplineTags: ['plan_followed'],
        emotion: 'calm',
        executionScore: 5,
      }),
      makeTrade({
        id: '2',
        date: '2026-10-01',
        openTime: '21:15',
        symbol: 'BTC',
        strategy: 'C/1h收缩',
        profitLoss: -80,
        disciplineTags: ['fomo', 'late_stop'],
        emotion: 'anxious',
        executionScore: 2,
      }),
    ];

    const attr = calcAttribution(trades);
    assert.equal(attr.byDiscipline[0].key, 'fomo');
    assert.equal(attr.byDiscipline[0].totalPL, -80);
    assert.equal(attr.byLevel[0].key, 'A+');
    assert.equal(attr.byLevel[1].key, 'C');
    assert.equal(attr.bySymbol[0].key, 'ETH');
    assert.equal(attr.bySession.length, 2);

    const daily = calcDailyPnlMap(trades);
    assert.equal(daily['2026-10-01'].totalPL, 40);
    assert.equal(daily['2026-10-01'].count, 2);
  });
});

describe('exportReport', () => {
  it('builds UTF-8 BOM CSV and Markdown review report', () => {
    const trades = [
      makeTrade({ id: '1', remark: '严格按计划执行, 止盈出场', profitLoss: 100 }),
    ];
    const csv = buildTradesCsv(trades);
    assert.ok(csv.startsWith('\uFEFF'));
    assert.ok(csv.includes('"严格按计划执行, 止盈出场"'));

    const stats = calcSummaryStats(trades);
    const attr = calcAttribution(trades);
    const md = buildMarkdownReviewReport({
      accountName: '主账户',
      startDate: '',
      endDate: '',
      balance: 1100,
      stats,
      tradingDrawdown: { percent: 0, amount: 0 },
      attribution: attr,
      trades,
    });
    assert.ok(md.includes('# 交易复盘报告（主账户）'));
    assert.ok(md.includes('严格按计划执行, 止盈出场'));
  });
});

describe('1R, fee, riskGuard & quickOptions', () => {
  it('computes average R multiple and total fee', () => {
    const trades = [
      makeTrade({ id: '1', profitLoss: 150, plannedRisk: 50, fee: 3.5 }),
      makeTrade({ id: '2', profitLoss: -50, plannedRisk: 50, fee: 2.5 }),
      makeTrade({ id: '3', profitLoss: 20, plannedRisk: 0, fee: 1 }),
    ];
    const stats = calcSummaryStats(trades);
    assert.equal(stats.rTradeCount, 2);
    assert.equal(stats.totalR, 2);
    assert.equal(stats.avgR, 1);
    assert.equal(stats.totalFee, 7);
  });

  it('evaluates daily risk guard thresholds', () => {
    const trades = [
      makeTrade({ id: '1', date: '2026-10-01', openTime: '09:00', profitLoss: -30 }),
      makeTrade({ id: '2', date: '2026-10-01', openTime: '10:00', profitLoss: -25 }),
      makeTrade({ id: '3', date: '2026-10-01', openTime: '11:00', profitLoss: 0, isClosed: false }),
    ];
    const status = evaluateRiskGuard(
      trades,
      { enabled: true, dailyMaxLoss: 50, dailyMaxTrades: 3, maxLossStreak: 2 },
      '2026-10-01'
    );
    assert.equal(status.triggered, true);
    assert.equal(status.alerts.length, 3);
    assert.equal(status.todayPL, -55);
    assert.equal(status.todayCount, 3);
    assert.equal(status.currentLossStreak, 2);
  });

  it('normalizes strategies and riskGuard in quickOptions', () => {
    const res = normalizeQuickOptions({
      symbols: ['BTC', 'btc'],
      directions: ['做多'],
      strategies: ['突破回踩', ''],
      riskGuard: { enabled: true, dailyMaxLoss: -10, dailyMaxTrades: 4.9, maxLossStreak: 2 },
    });
    assert.deepEqual(res.value.symbols, ['BTC']);
    assert.deepEqual(res.value.strategies, ['突破回踩']);
    assert.equal(res.value.riskGuard.dailyMaxLoss, 0);
    assert.equal(res.value.riskGuard.dailyMaxTrades, 4);
    assert.equal(res.value.riskGuard.maxLossStreak, 2);
  });
});

describe('parseImportContent', () => {
  it('round-trips exported CSV and JSON with duplicate detection', () => {
    const existing = [
      makeTrade({
        id: 'old-1',
        symbol: 'ETH2000C',
        date: '2026-10-01',
        openTime: '09:30',
        profitLoss: 100,
        openAmount: 200,
        plannedRisk: 50,
        fee: 2,
        chartUrl: 'https://www.tradingview.com/x/demo',
        remark: '回踩确认, 严格止盈',
      }),
    ];

    // CSV 导出再导入
    const csv = buildTradesCsv([
      ...existing,
      makeTrade({
        id: 'new-1',
        symbol: 'BTC',
        date: '2026-10-02',
        openTime: '14:00',
        profitLoss: -40,
        openAmount: 150,
        plannedRisk: 40,
        fee: 1.5,
        disciplineTags: ['fomo'],
        emotion: 'anxious',
      }),
    ]);

    const csvParsed = parseImportContent({
      text: csv,
      format: 'csv',
      accountId: 1,
      existingTrades: existing,
    });
    assert.equal(csvParsed.errors.length, 0);
    assert.equal(csvParsed.duplicateTrades.length, 1);
    assert.equal(csvParsed.trades.length, 1);
    assert.equal(csvParsed.trades[0].symbol, 'BTC');
    assert.equal(csvParsed.trades[0].plannedRisk, 40);
    assert.deepEqual(csvParsed.trades[0].disciplineTags, ['fomo']);

    // JSON 导入含 fundRecords
    const jsonText = JSON.stringify({
      trades: [
        {
          交易品种: 'SOL',
          交易方向: '做多',
          入场策略: '突破回踩',
          仓位: '10%',
          开仓金额: 100,
          开仓时间: '2026-10-03 10:15',
          平仓原因: '止盈',
          备注: '顺势单',
          盈亏金额: 60,
          状态: '已平仓',
          执行度: '5/5',
          纪律标签: '遵守计划',
          情绪状态: '冷静',
          计划风险: 20,
          手续费: 1,
          图表链接: 'https://www.tradingview.com/x/sol',
        },
      ],
      fundRecords: [{ 类型: '入金', 金额: 500, 日期: '2026-10-01' }],
    });

    const jsonParsed = parseImportContent({
      text: jsonText,
      format: 'json',
      accountId: 2,
    });
    assert.equal(jsonParsed.errors.length, 0);
    assert.equal(jsonParsed.trades.length, 1);
    assert.equal(jsonParsed.trades[0].accountId, 2);
    assert.equal(jsonParsed.trades[0].executionScore, 5);
    assert.equal(jsonParsed.trades[0].plannedRisk, 20);
    assert.equal(jsonParsed.fundRecords.length, 1);
    assert.equal(jsonParsed.fundRecords[0].type, 'deposit');
  });
});
