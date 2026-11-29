import {
  DISCIPLINE_TAG_OPTIONS,
  EMOTION_OPTIONS,
  clampExecutionScore,
  type DisciplineTag,
  type Emotion,
} from './review';
import {
  createFundRecordSchema,
  createTradeSchema,
  type CloseReason,
  type CreateFundRecordInput,
  type CreateTradeInput,
  type FundRecord,
  type Trade,
} from './schema';

export interface ImportParseResult {
  trades: CreateTradeInput[];
  duplicateTrades: CreateTradeInput[];
  fundRecords: CreateFundRecordInput[];
  duplicateFundRecords: CreateFundRecordInput[];
  errors: { row: number; message: string }[];
}

const EMOTION_BY_LABEL = new Map<string, Emotion>(
  EMOTION_OPTIONS.map((o) => [o.label, o.value])
);
const DISCIPLINE_BY_LABEL = new Map<string, DisciplineTag>(
  DISCIPLINE_TAG_OPTIONS.map((o) => [o.label, o.value])
);

function parseCloseReason(raw: unknown, isClosed: boolean): CloseReason {
  if (!isClosed) return 'pending';
  const s = String(raw ?? '').trim();
  if (s === 'profit' || s === '止盈') return 'profit';
  if (s === 'loss' || s === 'stop_loss' || s === '止损') return 'loss';
  if (s === 'other' || s.startsWith('其他')) return 'other';
  if (s === 'pending' || s === '持有中') return 'pending';
  return 'profit';
}

function parseStatusClosed(raw: unknown, closeReasonRaw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim();
  if (s === '持有中' || s === 'false' || s === 'open') return false;
  if (s === '已平仓' || s === 'true' || s === 'closed') return true;
  const reason = String(closeReasonRaw ?? '').trim();
  if (reason === '持有中' || reason === 'pending') return false;
  return true;
}

function parsePosition(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  const cleaned = String(raw ?? '').replace(/%/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseExecScore(raw: unknown): number {
  if (typeof raw === 'number') return clampExecutionScore(raw);
  const s = String(raw ?? '').trim();
  if (!s || s === '未评分') return 0;
  const match = /^(\d+)/.exec(s);
  return match ? clampExecutionScore(Number(match[1])) : 0;
}

function parseEmotionValue(raw: unknown): Emotion {
  const s = String(raw ?? '').trim();
  if (!s || s === '未记录') return '';
  if (EMOTION_BY_LABEL.has(s)) return EMOTION_BY_LABEL.get(s)!;
  return EMOTION_OPTIONS.some((o) => o.value === s) ? (s as Emotion) : '';
}

function parseDisciplineList(raw: unknown): DisciplineTag[] {
  if (Array.isArray(raw)) {
    return raw
      .map((x) => String(x).trim())
      .map((s) => DISCIPLINE_BY_LABEL.get(s) ?? s)
      .filter((s): s is DisciplineTag =>
        DISCIPLINE_TAG_OPTIONS.some((o) => o.value === s)
      );
  }
  const s = String(raw ?? '').trim();
  if (!s || s === '无') return [];
  return s
    .split(/[、,，]/)
    .map((x) => x.trim())
    .map((item) => DISCIPLINE_BY_LABEL.get(item) ?? item)
    .filter((item): item is DisciplineTag =>
      DISCIPLINE_TAG_OPTIONS.some((o) => o.value === item)
    );
}

function extractDateAndTime(
  dateRaw: unknown,
  openTimeRaw: unknown
): { date: string; openTime: string } {
  const dStr = String(dateRaw ?? '').trim();
  const tStr = String(openTimeRaw ?? '').trim();

  // "2026-10-01 09:30" 格式兼容
  const combined = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/.exec(tStr);
  if (combined) {
    return {
      date: dStr || combined[1],
      openTime: combined[2],
    };
  }
  return {
    date: dStr,
    openTime: /^\d{2}:\d{2}$/.test(tStr) ? tStr : '',
  };
}

/** 若导出时把备注拼在「其他（xxx）」里且无独立备注列，则自动抽出括号内文本 */
function extractRemark(remarkRaw: unknown, closeReasonRaw: unknown): string {
  const r = String(remarkRaw ?? '').trim();
  if (r) return r;
  const cr = String(closeReasonRaw ?? '').trim();
  const match = /^其他[（(](.+)[）)]$/.exec(cr);
  return match ? match[1].trim() : '';
}

function tradeFingerprint(t: {
  date: string;
  openTime?: string;
  symbol: string;
  profitLoss: number;
  openAmount: number;
}): string {
  return [
    t.date,
    t.openTime ?? '',
    t.symbol.trim().toLowerCase(),
    Number(t.profitLoss).toFixed(2),
    Number(t.openAmount).toFixed(2),
  ].join('|');
}

function fundFingerprint(r: { date: string; type: string; amount: number }): string {
  return [r.date, r.type, Number(r.amount).toFixed(2)].join('|');
}

function mapRawTradeObject(
  row: Record<string, unknown>,
  accountId: number
): unknown {
  const closeReasonRaw = row.closeReason ?? row.close_reason ?? row['平仓原因'];
  const statusRaw = row.isClosed ?? row.is_closed ?? row['状态'];
  const isClosed = parseStatusClosed(statusRaw, closeReasonRaw);
  const { date, openTime } = extractDateAndTime(
    row.date ?? row['日期'],
    row.openTime ?? row.open_time ?? row['开仓时间']
  );
  const directionRaw = String(row.direction ?? row['交易方向'] ?? '').trim();

  return {
    symbol: String(row.symbol ?? row['交易品种'] ?? '').trim(),
    direction: directionRaw === '未指定' ? '' : directionRaw,
    strategy: String(row.strategy ?? row['入场策略'] ?? '').trim(),
    position: parsePosition(row.position ?? row['仓位'] ?? row['仓位(%)']),
    openAmount: row.openAmount ?? row.open_amount ?? row['开仓金额'] ?? 0,
    openTime,
    date,
    isClosed,
    closeReason: parseCloseReason(closeReasonRaw, isClosed),
    remark: extractRemark(row.remark ?? row['备注'] ?? row['复盘备注'], closeReasonRaw),
    profitLoss: row.profitLoss ?? row.profit_loss ?? row['盈亏金额'] ?? 0,
    executionScore: parseExecScore(row.executionScore ?? row.execution_score ?? row['执行度']),
    disciplineTags: parseDisciplineList(
      row.disciplineTags ?? row.discipline_tags ?? row['纪律标签']
    ),
    emotion: parseEmotionValue(row.emotion ?? row['情绪状态']),
    plannedRisk:
      row.plannedRisk ?? row.planned_risk ?? row['计划风险'] ?? row['计划风险(1R)'] ?? 0,
    fee: row.fee ?? row['手续费'] ?? 0,
    chartUrl: String(row.chartUrl ?? row.chart_url ?? row['图表链接'] ?? '').trim(),
    accountId,
  };
}

function mapRawFundObject(
  row: Record<string, unknown>,
  accountId: number
): unknown {
  const rawType = String(row.type ?? row['类型'] ?? '').trim();
  const type = rawType === '出金' || rawType === 'withdraw' ? 'withdraw' : 'deposit';
  return {
    type,
    amount: row.amount ?? row['金额'],
    date: String(row.date ?? row['日期'] ?? '').trim(),
    accountId,
  };
}

/** RFC 4180 CSV 解析器：支持含逗号/换行/双引号转义的单元格，并自动剥离 UTF-8 BOM */
export function parseCsvRows(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function parseImportContent(input: {
  text: string;
  format: 'json' | 'csv';
  accountId: number;
  existingTrades?: Trade[];
  existingFundRecords?: FundRecord[];
}): ImportParseResult {
  const { text, format, accountId, existingTrades = [], existingFundRecords = [] } = input;
  const existingTradeSet = new Set(existingTrades.map((t) => tradeFingerprint(t)));
  const existingFundSet = new Set(existingFundRecords.map((f) => fundFingerprint(f)));

  const trades: CreateTradeInput[] = [];
  const duplicateTrades: CreateTradeInput[] = [];
  const fundRecords: CreateFundRecordInput[] = [];
  const duplicateFundRecords: CreateFundRecordInput[] = [];
  const errors: { row: number; message: string }[] = [];

  let rawTrades: Record<string, unknown>[] = [];
  let rawFunds: Record<string, unknown>[] = [];

  if (format === 'json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return {
        trades,
        duplicateTrades,
        fundRecords,
        duplicateFundRecords,
        errors: [{ row: 1, message: 'JSON 格式无效，无法解析' }],
      };
    }

    if (Array.isArray(parsed)) {
      rawTrades = parsed.filter(
        (x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object'
      );
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.trades)) {
        rawTrades = obj.trades.filter(
          (x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object'
        );
      }
      if (Array.isArray(obj.fundRecords)) {
        rawFunds = obj.fundRecords.filter(
          (x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object'
        );
      }
    } else {
      return {
        trades,
        duplicateTrades,
        fundRecords,
        duplicateFundRecords,
        errors: [{ row: 1, message: 'JSON 根节点必须是对象或交易数组' }],
      };
    }
  } else {
    const csvRows = parseCsvRows(text);
    if (csvRows.length < 2) {
      return {
        trades,
        duplicateTrades,
        fundRecords,
        duplicateFundRecords,
        errors: [{ row: 1, message: 'CSV 至少需要包含表头与一行数据' }],
      };
    }
    const headers = csvRows[0].map((h) => h.trim());
    rawTrades = csvRows.slice(1).map((cols) => {
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = cols[idx] ?? '';
      });
      return obj;
    });
  }

  rawTrades.forEach((row, index) => {
    const mapped = mapRawTradeObject(row, accountId);
    const res = createTradeSchema.safeParse(mapped);
    if (!res.success) {
      errors.push({
        row: index + (format === 'csv' ? 2 : 1),
        message: res.error.issues[0]?.message ?? '交易字段校验失败',
      });
      return;
    }
    const fp = tradeFingerprint(res.data);
    if (existingTradeSet.has(fp)) {
      duplicateTrades.push(res.data);
    } else {
      existingTradeSet.add(fp);
      trades.push(res.data);
    }
  });

  rawFunds.forEach((row, index) => {
    const mapped = mapRawFundObject(row, accountId);
    const res = createFundRecordSchema.safeParse(mapped);
    if (!res.success) {
      errors.push({
        row: index + 1,
        message: `出入金第 ${index + 1} 条：${res.error.issues[0]?.message ?? '校验失败'}`,
      });
      return;
    }
    const fp = fundFingerprint(res.data);
    if (existingFundSet.has(fp)) {
      duplicateFundRecords.push(res.data);
    } else {
      existingFundSet.add(fp);
      fundRecords.push(res.data);
    }
  });

  return { trades, duplicateTrades, fundRecords, duplicateFundRecords, errors };
}
