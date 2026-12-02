import type { AttributionRow, AttributionStats, MaxDrawdown, SummaryStats } from './analytics';
import { fmt, fmtSigned, getCloseReasonText } from './format';
import { disciplineLabel, emotionLabel, executionLabel } from './review';
import type { Currency, Trade } from './schema';

function csvCell(value: string | number): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** 导出 UTF-8 BOM CSV，确保 Windows Excel 打开中文不乱码 */
export function buildTradesCsv(trades: Trade[], currency: Currency = 'USD'): string {
  const headers = [
    '日期',
    '开仓时间',
    '交易品种',
    '交易方向',
    '入场策略',
    '仓位(%)',
    `开仓金额 (${currency})`,
    `计划风险(1R, ${currency})`,
    `手续费 (${currency})`,
    '状态',
    '平仓原因',
    `盈亏金额 (${currency})`,
    'R倍数',
    '执行度',
    '情绪状态',
    '纪律标签',
    '图表链接',
    '复盘备注',
  ];

  const rows = trades.map((t) => {
    const rText =
      t.isClosed && t.plannedRisk > 0 ? (t.profitLoss / t.plannedRisk).toFixed(2) : '';
    return [
      t.date,
      t.openTime,
      t.symbol,
      t.direction || '未指定',
      t.strategy,
      t.position,
      t.openAmount,
      t.plannedRisk || '',
      t.fee || '',
      t.isClosed ? '已平仓' : '持有中',
      t.isClosed ? getCloseReasonText(t.closeReason) : '持有中',
      t.isClosed ? t.profitLoss : 0,
      rText,
      executionLabel(t.executionScore),
      emotionLabel(t.emotion),
      t.disciplineTags.map(disciplineLabel).join('、'),
      t.chartUrl,
      t.remark,
    ];
  });

  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}`;
}

function formatRatio(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '-';
}

function formatAttributionLines(title: string, rows: AttributionRow[], currency: Currency): string[] {
  if (rows.length === 0) return [];
  const lines = [`### ${title}`, '| 维度 | 笔数(胜/负) | 胜率 | 均笔盈亏 | 累计盈亏 |', '| --- | ---: | ---: | ---: | ---: |'];
  for (const r of rows) {
    lines.push(
      `| ${r.label} | ${r.count} (${r.winCount}/${r.lossCount}) | ${r.winRate}% | ${fmtSigned(r.avgPL, { currency })} | ${fmtSigned(r.totalPL, { currency })} |`
    );
  }
  lines.push('');
  return lines;
}

export function buildMarkdownReviewReport(input: {
  accountName: string;
  startDate: string;
  endDate: string;
  balance: number;
  currency?: Currency;
  stats: SummaryStats;
  tradingDrawdown: MaxDrawdown;
  attribution: AttributionStats;
  trades: Trade[];
}): string {
  const { accountName, startDate, endDate, balance, stats, tradingDrawdown, attribution, trades } =
    input;
  const currency = input.currency ?? 'USD';
  const rangeText =
    startDate || endDate ? `${startDate || '最早'} ~ ${endDate || '至今'}` : '全部历史';

  const lines: string[] = [
    `# 交易复盘报告（${accountName}）`,
    `- **统计区间**：${rangeText}`,
    `- **当前余额**：${fmt(balance, { currency })}`,
    `- **已平仓笔数**：${stats.tradeCount}（胜 ${stats.winCount} / 负 ${stats.lossCount}）`,
    `- **净盈亏**：${fmtSigned(stats.total, { currency })} · **胜率**：${stats.winRate}% · **盈亏比**：${formatRatio(stats.profitRatio)} · **盈利因子**：${formatRatio(stats.profitFactor)} · **期望值**：${Number.isFinite(stats.expectancy) ? fmtSigned(stats.expectancy, { currency }) : '-'}`,
    ...(stats.rTradeCount > 0 || stats.totalFee > 0
      ? [
          `- **风控与成本**：${
            stats.rTradeCount > 0
              ? `平均 ${stats.avgR >= 0 ? '+' : ''}${stats.avgR.toFixed(2)}R（累计 ${stats.totalR >= 0 ? '+' : ''}${stats.totalR.toFixed(2)}R，${stats.rTradeCount} 笔）`
              : '未录 1R'
          } · 累计手续费 ${fmt(stats.totalFee, { currency })}`,
        ]
      : []),
    `- **纯交易最大回撤**：${tradingDrawdown.percent.toFixed(1)}%（${fmt(tradingDrawdown.amount, { currency })}）`,
    '',
    ...formatAttributionLines('纪律标签归因', attribution.byDiscipline, currency),
    ...formatAttributionLines('策略分级归因', attribution.byLevel, currency),
    ...formatAttributionLines('情绪状态归因', attribution.byEmotion, currency),
    ...formatAttributionLines('品种表现', attribution.bySymbol.slice(0, 10), currency),
  ];

  const noted = trades.filter((t) => t.remark.trim() !== '').slice(0, 12);
  if (noted.length > 0) {
    lines.push('### 重点复盘笔记（近期含备注交易）');
    for (const t of noted) {
      const plText = t.isClosed ? fmtSigned(t.profitLoss, { currency }) : '持有中';
      const tagsText = t.disciplineTags.length
        ? ` [${t.disciplineTags.map(disciplineLabel).join('、')}]`
        : '';
      lines.push(
        `- **${t.date} ${t.symbol}** (${plText}${tagsText})：${t.remark.replace(/\s+/g, ' ').trim()}`
      );
    }
    lines.push('');
  }

  lines.push(
    '---',
    '请基于以上数据帮我分析：1）当前最大的亏损来源（纪律、情绪还是策略级别）；2）下周最值得砍掉或加倍执行的 1-2 条动作。'
  );

  return lines.join('\n');
}
