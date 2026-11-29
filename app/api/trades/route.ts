import { NextResponse } from 'next/server';
import { getSupabase, toPublicError } from '@/lib/supabase';
import { recalcAndPersistBalance } from '@/lib/balance';
import { parseStrategyLevel } from '@/lib/tradeLevel';
import { buildTradeInsertRow, writeTrade } from '@/lib/tradeWrite';
import {
  DEFAULT_ACCOUNT_ID,
  createTradeSchema,
  updateTradeSchema,
  parseTrade,
  parseAccountIdParam,
} from '@/lib/schema';

/** 默认账户额外包含 account_id 为 null 的历史数据 */
function accountScope(accountId: number): string {
  return accountId === DEFAULT_ACCOUNT_ID
    ? `account_id.eq.${accountId},account_id.is.null`
    : `account_id.eq.${accountId}`;
}

function fail(message: string, status = 500, error?: unknown) {
  if (error) console.error(message, error);
  return NextResponse.json({ error: message }, { status });
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const keyword = searchParams.get('keyword')?.trim();
    const direction = searchParams.get('direction')?.trim();
    const strategy = searchParams.get('strategy')?.trim();
    const status = searchParams.get('status');
    const emotion = searchParams.get('emotion')?.trim();
    const disciplineTag = searchParams.get('disciplineTag')?.trim();
    const level = searchParams.get('level')?.trim();
    const plFilter = searchParams.get('plFilter')?.trim();
    const rawPage = searchParams.get('page');
    const rawPageSize = searchParams.get('pageSize');
    const accountId = parseAccountIdParam(searchParams.get('accountId'));
    if (accountId === null) return fail('accountId 不合法', 400);

    const page = rawPage ? Number(rawPage) : 0;
    const pageSize = rawPageSize ? Number(rawPageSize) : 0;
    if (Boolean(rawPage) !== Boolean(rawPageSize)) {
      return fail('page 与 pageSize 必须同时提供', 400);
    }
    if ((rawPage && (!Number.isInteger(page) || page < 1)) ||
      (rawPageSize && (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100))) {
      return fail('分页参数不合法', 400);
    }
    if (status && status !== 'open' && status !== 'closed') return fail('状态筛选不合法', 400);
    if (plFilter && plFilter !== 'win' && plFilter !== 'loss') return fail('盈亏筛选不合法', 400);

    // 复盘维度 / 数值盈亏 / 策略分级前缀在应用层过滤，原因：
    // 1) profit_loss 在库里为 text 列，不能直接用 SQL 做数值比较；
    // 2) emotion / discipline_tags 在未跑迁移 004 时可能缺列，应用层过滤可平滑降级。
    const needsPostFilter = Boolean(emotion || disciplineTag || level || plFilter);

    let query = getSupabase()
      .from('trades')
      .select('*', { count: page && !needsPostFilter ? 'exact' : undefined })
      .or(accountScope(accountId))
      .order('date', { ascending: false })
      .order('created_at', { ascending: false });

    if (startDate) query = query.gte('date', startDate);
    if (endDate) query = query.lte('date', endDate);
    if (keyword) query = query.ilike('symbol', `%${keyword}%`);
    if (direction) query = query.eq('direction', direction);
    if (strategy) query = query.ilike('strategy', `%${strategy}%`);
    if (status) query = query.eq('is_closed', status === 'closed');
    if (page && !needsPostFilter) query = query.range((page - 1) * pageSize, page * pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw error;

    let trades = (data ?? []).map((row: Record<string, unknown>) => parseTrade(row));

    if (needsPostFilter) {
      trades = trades.filter((t) => {
        if (emotion && t.emotion !== emotion) return false;
        if (disciplineTag && !t.disciplineTags.includes(disciplineTag as (typeof t.disciplineTags)[number])) {
          return false;
        }
        if (level) {
          const parsedLevel = parseStrategyLevel(t.strategy) ?? 'ungraded';
          if (parsedLevel !== level) return false;
        }
        if (plFilter === 'win' && (!t.isClosed || t.profitLoss <= 0)) return false;
        if (plFilter === 'loss' && (!t.isClosed || t.profitLoss >= 0)) return false;
        return true;
      });
      const total = trades.length;
      const paged = page ? trades.slice((page - 1) * pageSize, page * pageSize) : trades;
      return NextResponse.json({
        trades: paged,
        ...(page ? { page, pageSize, total } : {}),
      });
    }

    return NextResponse.json({
      trades,
      ...(page ? { page, pageSize, total: count ?? 0 } : {}),
    });
  } catch (error) {
    return fail(toPublicError(error, 'Failed to fetch trades'), 500, error);
  }
}

export async function POST(request: Request) {
  try {
    const parsed = createTradeSchema.safeParse(await request.json());
    if (!parsed.success) {
      return fail(parsed.error.issues[0]?.message ?? '请求参数不合法', 400);
    }
    const input = parsed.data;
    const sb = getSupabase();

    const insertPayload = buildTradeInsertRow(input);

    const trade = await writeTrade(insertPayload, (data) =>
      sb.from('trades').insert(data).select().single()
    );
    const insertedId = (trade as Record<string, unknown>).id as string;

    const newBalance = await recalcAndPersistBalance(input.accountId);

    // 余额不能为负：不合法则回滚刚插入的交易
    if (newBalance < 0) {
      await sb.from('trades').delete().eq('id', insertedId);
      await recalcAndPersistBalance(input.accountId);
      return fail('余额不足，无法添加这笔亏损交易', 400);
    }

    return NextResponse.json({
      trade: parseTrade(trade),
      balance: newBalance,
    });
  } catch (error) {
    return fail(toPublicError(error, 'Failed to create trade'), 500, error);
  }
}

export async function PUT(request: Request) {
  try {
    const parsed = updateTradeSchema.safeParse(await request.json());
    if (!parsed.success) {
      return fail(parsed.error.issues[0]?.message ?? '请求参数不合法', 400);
    }
    const { id, accountId: clientAccountId, ...rest } = parsed.data;

    const sb = getSupabase();
    const { data: oldTrade, error: findError } = await sb
      .from('trades')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (findError) throw findError;
    if (!oldTrade) return fail('Trade not found', 404);

    // 余额重算必须以该行实际归属的账户为准，不信任客户端传的 accountId
    const accountId = oldTrade.account_id != null ? Number(oldTrade.account_id) : clientAccountId;

    const updateData: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (rest.symbol !== undefined) updateData.symbol = rest.symbol;
    if (rest.direction !== undefined) updateData.direction = rest.direction;
    if (rest.strategy !== undefined) updateData.strategy = rest.strategy;
    if (rest.position !== undefined) updateData.position = rest.position;
    if (rest.openAmount !== undefined) updateData.open_amount = String(rest.openAmount);
    if (rest.openTime !== undefined) updateData.open_time = rest.openTime;
    if (rest.date !== undefined) updateData.date = rest.date;
    if (rest.isClosed !== undefined) updateData.is_closed = rest.isClosed;
    if (rest.executionScore !== undefined) updateData.execution_score = rest.executionScore;
    if (rest.disciplineTags !== undefined) updateData.discipline_tags = rest.disciplineTags;
    if (rest.emotion !== undefined) updateData.emotion = rest.emotion;
    if (rest.plannedRisk !== undefined) updateData.planned_risk = rest.plannedRisk;
    if (rest.fee !== undefined) updateData.fee = rest.fee;
    if (rest.chartUrl !== undefined) updateData.chart_url = rest.chartUrl;
    const closed = rest.isClosed ?? Boolean(oldTrade.is_closed);
    if (rest.isClosed !== undefined || rest.closeReason !== undefined) {
      updateData.close_reason = closed ? (rest.closeReason ?? oldTrade.close_reason) : 'pending';
    }
    if (rest.remark !== undefined) updateData.remark = rest.remark.trim() ? rest.remark.trim() : null;
    if (rest.profitLoss !== undefined) {
      updateData.profit_loss = String(closed ? rest.profitLoss : 0);
    }
    // 取消平仓（已平仓 → 持有中）时，清掉旧盈亏避免参与余额结算，但保留备注心得
    if (rest.isClosed === false) {
      updateData.profit_loss = '0';
    }

    const updated = await writeTrade(updateData, (data) =>
      sb.from('trades').update(data).eq('id', id).select().single()
    );

    const newBalance = await recalcAndPersistBalance(accountId);

    if (newBalance < 0) {
      // 回滚本次修改
      await sb
        .from('trades')
        .update({
          symbol: oldTrade.symbol,
          direction: oldTrade.direction,
          strategy: oldTrade.strategy,
          position: oldTrade.position,
          open_amount: oldTrade.open_amount,
          open_time: oldTrade.open_time,
          close_reason: oldTrade.close_reason,
          remark: oldTrade.remark,
          profit_loss: oldTrade.profit_loss,
          date: oldTrade.date,
          is_closed: oldTrade.is_closed,
          execution_score: oldTrade.execution_score,
          discipline_tags: oldTrade.discipline_tags,
          emotion: oldTrade.emotion,
          planned_risk: oldTrade.planned_risk,
          fee: oldTrade.fee,
          chart_url: oldTrade.chart_url,
        })
        .eq('id', id);
      await recalcAndPersistBalance(accountId);
      return fail('修改后的盈亏会导致余额为负数，无法保存', 400);
    }

    return NextResponse.json({
      trade: parseTrade(updated),
      balance: newBalance,
    });
  } catch (error) {
    return fail(toPublicError(error, 'Failed to update trade'), 500, error);
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const accountIdParam = searchParams.get('accountId');

    if (!id) return fail('Trade ID is required', 400);

    const sb = getSupabase();
    const { data: trade, error: findError } = await sb
      .from('trades')
      .select('id, account_id')
      .eq('id', id)
      .maybeSingle();

    if (findError) throw findError;
    if (!trade) return fail('Trade not found', 404);

    const accountId = Number(trade.account_id ?? accountIdParam) || DEFAULT_ACCOUNT_ID;

    const { error: deleteError } = await sb.from('trades').delete().eq('id', id);
    if (deleteError) throw deleteError;

    const newBalance = await recalcAndPersistBalance(accountId);
    return NextResponse.json({ success: true, balance: newBalance });
  } catch (error) {
    return fail(toPublicError(error, 'Failed to delete trade'), 500, error);
  }
}
