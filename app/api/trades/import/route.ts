import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase, toPublicError } from '@/lib/supabase';
import { recalcAndPersistBalance } from '@/lib/balance';
import { buildTradeInsertRow, writeTrade } from '@/lib/tradeWrite';
import {
  DEFAULT_ACCOUNT_ID,
  createFundRecordSchema,
  createTradeSchema,
} from '@/lib/schema';

const MAX_BATCH = 500;

const importPayloadSchema = z.object({
  accountId: z.coerce.number().int().positive().default(DEFAULT_ACCOUNT_ID),
  trades: z.array(createTradeSchema).max(MAX_BATCH, `单次最多导入 ${MAX_BATCH} 条交易`).default([]),
  fundRecords: z
    .array(createFundRecordSchema)
    .max(MAX_BATCH, `单次最多导入 ${MAX_BATCH} 条出入金`)
    .default([]),
});

export async function POST(request: Request) {
  const sb = getSupabase();
  const insertedTradeIds: string[] = [];
  const insertedFundIds: string[] = [];

  try {
    const parsed = importPayloadSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? '导入参数不合法' },
        { status: 400 }
      );
    }

    const { accountId, trades, fundRecords } = parsed.data;
    if (trades.length === 0 && fundRecords.length === 0) {
      return NextResponse.json({ error: '没有可导入的数据' }, { status: 400 });
    }

    // 1. 先批量写入出入金
    if (fundRecords.length > 0) {
      const fundRows = fundRecords.map((r) => ({
        type: r.type,
        amount: String(r.amount),
        date: r.date,
        account_id: accountId,
      }));
      const { data: fundData, error: fundError } = await sb
        .from('fund_records')
        .insert(fundRows)
        .select('id');
      if (fundError) throw fundError;
      for (const row of fundData ?? []) {
        insertedFundIds.push(String((row as { id: unknown }).id));
      }
    }

    // 2. 再写入交易（复用 writeTrade 探测缺列后统一批量插入剩余行，兼顾降级与速度）
    if (trades.length > 0) {
      const firstRow = buildTradeInsertRow({ ...trades[0], accountId });
      const firstInserted = await writeTrade(firstRow, (data) =>
        sb.from('trades').insert(data).select().single()
      );
      const firstObj = firstInserted as Record<string, unknown>;
      insertedTradeIds.push(String(firstObj.id));

      // 第一条成功后，以它最终保留下来的列集合作为模板批量插入其余条目
      if (trades.length > 1) {
        const allowedKeys = new Set(Object.keys(firstObj));
        const restRows = trades.slice(1).map((t) => {
          const full = buildTradeInsertRow({ ...t, accountId });
          const filtered: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(full)) {
            if (allowedKeys.has(k)) filtered[k] = v;
          }
          return filtered;
        });

        const { data: restData, error: restError } = await sb
          .from('trades')
          .insert(restRows)
          .select('id');
        if (restError) throw restError;
        for (const row of restData ?? []) {
          insertedTradeIds.push(String((row as { id: unknown }).id));
        }
      }
    }

    const newBalance = await recalcAndPersistBalance(accountId);
    if (newBalance < 0) {
      if (insertedTradeIds.length > 0) {
        await sb.from('trades').delete().in('id', insertedTradeIds);
      }
      if (insertedFundIds.length > 0) {
        await sb.from('fund_records').delete().in('id', insertedFundIds);
      }
      await recalcAndPersistBalance(accountId);
      return NextResponse.json(
        { error: '导入后账户余额为负，已自动回滚本次导入' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      importedTrades: insertedTradeIds.length,
      importedFundRecords: insertedFundIds.length,
      balance: newBalance,
    });
  } catch (error) {
    // 任一步异常回滚已插入记录，避免半导入状态
    if (insertedTradeIds.length > 0) {
      await sb.from('trades').delete().in('id', insertedTradeIds);
    }
    if (insertedFundIds.length > 0) {
      await sb.from('fund_records').delete().in('id', insertedFundIds);
    }
    console.error('Import failed:', error);
    return NextResponse.json(
      { error: toPublicError(error, '导入失败，请稍后重试') },
      { status: 500 }
    );
  }
}
