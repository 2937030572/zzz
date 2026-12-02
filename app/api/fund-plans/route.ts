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
  usdCnyRate: z.number().finite().positive().max(1000).nullable().optional(),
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
  if (/usd_cny_rate/i.test(e?.message ?? '')) {
    return NextResponse.json({ error: '手动汇率字段尚未初始化，请执行 009_monthly_risk_rate.sql' }, { status: 501 });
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

function getMonthRange(rawMonth: string | null) {
  const month = rawMonth ?? new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, monthNumber] = month.split('-').map(Number);
  if (year < 2000 || year > 2100) return null;
  const start = `${month}-01`;
  const next = new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 10);
  return { month, start, next };
}

/** 汇总本月所有账户已平仓盈亏，按账户币种分组；净亏损由客户端按手动汇率折成人民币。 */
async function getMonthlyRealizedPnl(
  sb: ReturnType<typeof getSupabase>,
  start: string,
  next: string
) {
  const { data: accounts, error: accountsError } = await sb.from('accounts').select('id,currency');
  if (accountsError) throw accountsError;

  const currencies = new Map<number, 'USD' | 'CNY'>();
  for (const account of accounts ?? []) {
    currencies.set(Number(account.id), account.currency === 'CNY' ? 'CNY' : 'USD');
  }
  // 历史 null account_id 以及默认账户均按 USD 处理。
  if (!currencies.has(DEFAULT_ACCOUNT_ID)) currencies.set(DEFAULT_ACCOUNT_ID, 'USD');

  let usd = 0;
  let cny = 0;
  let offset = 0;
  while (true) {
    const { data, error } = await sb
      .from('trades')
      .select('account_id,profit_loss')
      .eq('is_closed', true)
      .gte('date', start)
      .lt('date', next)
      .order('date', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + LOSS_PAGE_SIZE - 1);
    if (error) throw error;

    const rows = data ?? [];
    for (const row of rows) {
      const pnl = Number(row.profit_loss);
      if (!Number.isFinite(pnl)) continue;
      const accountId = row.account_id == null ? DEFAULT_ACCOUNT_ID : Number(row.account_id);
      if (currencies.get(accountId) === 'CNY') cny += pnl;
      else usd += pnl;
    }
    if (rows.length < LOSS_PAGE_SIZE) break;
    offset += LOSS_PAGE_SIZE;
  }

  return {
    usd: Math.round(usd * 100) / 100,
    cny: Math.round(cny * 100) / 100,
    hasUsdAccounts: [...currencies.values()].includes('USD'),
  };
}

export async function GET(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });

    const range = getMonthRange(new URL(request.url).searchParams.get('month'));
    if (!range) return NextResponse.json({ error: '月份格式无效' }, { status: 400 });

    const sb = getSupabase();
    const [plan, monthlyRealizedPnl] = await Promise.all([
      readActivePlan(sb, userId),
      getMonthlyRealizedPnl(sb, range.start, range.next),
    ]);

    return NextResponse.json(
      { plan, monthlyRealizedPnl, month: range.month },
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
      usd_cny_rate: input.usdCnyRate ?? null,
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
