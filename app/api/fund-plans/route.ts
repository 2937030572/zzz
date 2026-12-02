import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getSupabase, toPublicError } from '@/lib/supabase';
import { DEFAULT_ACCOUNT_ID } from '@/lib/schema';

const allocationSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(32),
  percent: z.number().finite().min(0).max(100),
});
const inputSchema = z.object({
  totalAssets: z.number().finite().min(0).max(1_000_000_000_000),
  investmentPercent: z.number().finite().min(0).max(100),
  allocations: z.array(allocationSchema).max(20),
});
const checkinSchema = z.object({
  action: z.literal('weekly-checkin'),
  week: z.string().regex(/^\d{4}-W\d{1,2}$/),
  checked: z.boolean(),
});
const LOSS_PAGE_SIZE = 500;
const LEGACY_PLAN_DATE = '2000-01-01';

async function uid() {
  return (await cookies()).get('tn_uid')?.value ?? null;
}

function safeError(error: unknown) {
  const e = error as { code?: string; message?: string };
  if (e?.code === '42P01' || /fund_plans.*does not exist/i.test(e?.message ?? '')) {
    return NextResponse.json({ error: '资金规划数据库尚未初始化，请执行 006_fund_plans.sql' }, { status: 501 });
  }
  return NextResponse.json({ error: toPublicError(error, '资金计划读取或保存失败') }, { status: 500 });
}

async function readActivePlan(sb: ReturnType<typeof getSupabase>, userId: string) {
  const { data, error } = await sb
    .from('fund_plans')
    .select('*')
    .eq('uid', userId)
    .order('updated_at', { ascending: false })
    .order('month', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** 已平仓交易的账户累计净亏损：盈利抵扣亏损，未平仓交易不计入。 */
async function getAccountNetLoss(sb: ReturnType<typeof getSupabase>, accountId: number) {
  const { data: aggregatedLoss, error: aggregateError } = await sb.rpc('fund_account_net_loss', {
    p_account_id: accountId,
  });
  if (!aggregateError) {
    const amount = Number(aggregatedLoss);
    if (Number.isFinite(amount)) return Math.max(0, Math.round(amount * 100) / 100);
  } else if (!['PGRST202', '42883'].includes(aggregateError.code ?? '')) {
    throw aggregateError;
  }

  // The migration is optional for correctness; paginate fully if the RPC has not been installed.
  let offset = 0;
  let netPnl = 0;

  while (true) {
    let query = sb
      .from('trades')
      .select('profit_loss')
      .eq('is_closed', true)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + LOSS_PAGE_SIZE - 1);

    if (accountId === DEFAULT_ACCOUNT_ID) {
      query = query.or(`account_id.eq.${DEFAULT_ACCOUNT_ID},account_id.is.null`);
    } else {
      query = query.eq('account_id', accountId);
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = data ?? [];
    for (const row of rows) {
      const pnl = Number(row.profit_loss);
      if (Number.isFinite(pnl)) netPnl += pnl;
    }

    if (rows.length < LOSS_PAGE_SIZE) break;
    offset += LOSS_PAGE_SIZE;
  }

  return Math.max(0, Math.round(-netPnl * 100) / 100);
}

export async function GET(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });

    const accountId = Number(new URL(request.url).searchParams.get('accountId'));
    if (!Number.isInteger(accountId) || accountId <= 0) {
      return NextResponse.json({ error: '交易账户无效' }, { status: 400 });
    }

    const sb = getSupabase();
    const [plan, accountNetLoss] = await Promise.all([
      readActivePlan(sb, userId),
      getAccountNetLoss(sb, accountId),
    ]);

    return NextResponse.json(
      { plan, accountNetLoss },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    return safeError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });

    const parsed = inputSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '资金计划格式不正确' }, { status: 400 });
    }

    const input = parsed.data;
    const allocationPercent = input.allocations.reduce((sum, item) => sum + item.percent, 0);
    if (input.investmentPercent + allocationPercent > 100.000001) {
      return NextResponse.json({ error: '投资比例与其他分配比例合计不能超过 100%' }, { status: 400 });
    }

    const investmentAmount = Math.round(input.totalAssets * input.investmentPercent) / 100;
    const allocations = input.allocations.map((item) => ({
      ...item,
      amount: Math.round(input.totalAssets * item.percent) / 100,
    }));
    const sb = getSupabase();
    const values = {
      total_assets: input.totalAssets,
      investment_percent: input.investmentPercent,
      investment_amount: investmentAmount,
      allocations,
      edit_count: 0,
      confirmed: false,
      rollover: null,
      updated_at: new Date().toISOString(),
    };

    let activePlan = await readActivePlan(sb, userId);
    let result = activePlan
      ? await sb.from('fund_plans').update(values).eq('uid', userId).eq('id', activePlan.id).select('*').single()
      : await sb.from('fund_plans').insert({ uid: userId, month: LEGACY_PLAN_DATE, ...values }).select('*').single();

    // Two first-time saves can race; if the unique key was claimed, update that row.
    if (!activePlan && result.error?.code === '23505') {
      activePlan = await readActivePlan(sb, userId);
      if (activePlan) {
        result = await sb
          .from('fund_plans')
          .update(values)
          .eq('uid', userId)
          .eq('id', activePlan.id)
          .select('*')
          .single();
      }
    }

    if (result.error) throw result.error;
    return NextResponse.json({ plan: result.data });
  } catch (error) {
    return safeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });

    const parsed = checkinSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: '周检查信息无效' }, { status: 400 });

    const sb = getSupabase();
    const plan = await readActivePlan(sb, userId);
    if (!plan) return NextResponse.json({ error: '请先保存资金规划' }, { status: 404 });

    const weeklyCheckin = { ...(plan.weekly_checkin ?? {}), [parsed.data.week]: parsed.data.checked };
    const { data, error } = await sb
      .from('fund_plans')
      .update({ weekly_checkin: weeklyCheckin, updated_at: new Date().toISOString() })
      .eq('uid', userId)
      .eq('id', plan.id)
      .select('*')
      .single();
    if (error) throw error;
    return NextResponse.json({ plan: data });
  } catch (error) {
    return safeError(error);
  }
}
