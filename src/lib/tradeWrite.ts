import type { CreateTradeInput } from './schema';

/**
 * 后加的可选列（direction 来自 003，复盘字段来自 004，风控与图表来自 005）。
 * 迁移脚本没跑时表结构可能是旧的，写入失败会逐个剔除缺列后重试，
 * 保证「没跑迁移」也不会写不进交易，只是新字段暂时存不下。
 */
export const OPTIONAL_TRADE_COLUMNS = [
  'direction',
  'execution_score',
  'discipline_tags',
  'emotion',
  'planned_risk',
  'fee',
  'chart_url',
] as const;

function missingColumnOf(error: unknown): string | null {
  const e = error as { code?: string; message?: string; details?: string } | null;
  if (!e) return null;
  const text = `${e.code ?? ''} ${e.message ?? ''} ${e.details ?? ''}`.toLowerCase();
  const looksMissing =
    text.includes('42703') ||
    text.includes('does not exist') ||
    text.includes('could not find') ||
    text.includes('schema cache');
  if (!looksMissing) return null;
  return OPTIONAL_TRADE_COLUMNS.find((column) => text.includes(column)) ?? null;
}

/** CHECK 约束拒绝写入（Postgres 23514 check_violation）时降级剔除 */
function checkViolationColumnOf(error: unknown): string | null {
  const e = error as { code?: string; message?: string; details?: string } | null;
  if (!e) return null;
  const text = `${e.message ?? ''} ${e.details ?? ''}`.toLowerCase();
  if (e.code !== '23514' && !text.includes('check constraint')) return null;
  return OPTIONAL_TRADE_COLUMNS.find((column) => text.includes(column)) ?? null;
}

export function buildTradeInsertRow(input: CreateTradeInput): Record<string, unknown> {
  return {
    symbol: input.symbol,
    direction: input.direction,
    strategy: input.strategy,
    position: input.position,
    open_amount: String(input.openAmount),
    open_time: input.openTime,
    close_reason: input.isClosed ? input.closeReason : 'pending',
    remark: input.remark?.trim() ? input.remark.trim() : null,
    profit_loss: String(input.isClosed ? input.profitLoss : 0),
    date: input.date,
    is_closed: input.isClosed,
    account_id: input.accountId,
    execution_score: input.executionScore,
    discipline_tags: input.disciplineTags,
    emotion: input.emotion,
    planned_risk: input.plannedRisk,
    fee: input.fee,
    chart_url: input.chartUrl,
  };
}

/** 写入 trades，遇到缺列 / 约束冲突就剔除该列重试，直到成功或确认是别的错误 */
export async function writeTrade<T>(
  payload: Record<string, unknown>,
  run: (data: Record<string, unknown>) => PromiseLike<{ data: T; error: unknown }>
): Promise<T> {
  let current = payload;
  for (let attempt = 0; attempt <= OPTIONAL_TRADE_COLUMNS.length; attempt += 1) {
    const result = await run(current);
    if (!result.error) return result.data;

    const column = missingColumnOf(result.error) ?? checkViolationColumnOf(result.error);
    if (!column || !(column in current)) throw result.error;

    current = { ...current };
    delete current[column];
  }
  throw new Error('写入 trades 失败');
}
