import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getSupabase, toPublicError } from '@/lib/supabase';
import { DEFAULT_ACCOUNT_ID } from '@/lib/schema';

const monthSchema = z.string().regex(/^\d{4}-\d{2}$/);
const allocationSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(32),
  percent: z.number().finite().min(0).max(100),
});
const inputSchema = z.object({
  month: monthSchema,
  totalAssets: z.number().finite().min(0).max(1_000_000_000_000),
  investmentPercent: z.number().finite().min(0).max(100),
  allocations: z.array(allocationSchema).max(20),
});
const rolloverSchema = z.object({
  month: monthSchema,
  allocationId: z.string().min(1).max(40),
  allocationName: z.string().trim().min(1).max(32),
  amount: z.number().finite().min(0).max(1_000_000_000),
});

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

export async function GET(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });
    const month = new URL(request.url).searchParams.get('month') ?? '';
    const accountId = Number(new URL(request.url).searchParams.get('accountId'));
    if (!monthSchema.safeParse(month).success) return NextResponse.json({ error: '月份格式错误' }, { status: 400 });
    const sb = getSupabase();
    const { data, error } = await sb.from('fund_plans').select('*').eq('uid', userId).eq('month', `${month}-01`).maybeSingle();
    if (error) throw error;
    let monthlyLossUsd = 0;
    if (Number.isInteger(accountId) && accountId > 0) {
      const start = `${month}-01`;
      const endDate = new Date(`${start}T12:00:00Z`);
      endDate.setUTCMonth(endDate.getUTCMonth() + 1);
      const end = endDate.toISOString().slice(0, 10);
      let query = sb.from('trades').select('profit_loss').eq('is_closed', true).gte('date', start).lt('date', end);
      if (accountId === DEFAULT_ACCOUNT_ID) query = query.or('account_id.eq.1,account_id.is.null');
      else query = query.eq('account_id', accountId);
      const { data: rows, error: tradesError } = await query;
      if (tradesError) throw tradesError;
      const netPnl = (rows ?? []).reduce((sum, row) => sum + (Number(row.profit_loss) || 0), 0);
      monthlyLossUsd = Math.max(0, -netPnl);
    }
    return NextResponse.json({ plan: data, monthlyLossUsd });
  } catch (error) {
    return safeError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });
    const parsed = inputSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '资金计划格式不正确' }, { status: 400 });
    const input = parsed.data;
    const invest = Math.round(input.totalAssets * input.investmentPercent) / 100;
    const otherPercent = input.allocations.reduce((sum, item) => sum + item.percent, 0);
    if (input.investmentPercent + otherPercent > 100.005) return NextResponse.json({ error: '投资比例与其他分配比例合计不能超过 100%' }, { status: 400 });
    const sb = getSupabase();
    const month = `${input.month}-01`;
    const normalizedAllocations = input.allocations.map((item) => ({ ...item, amount: Math.round(input.totalAssets * item.percent) / 100 }));
    const { data, error } = await sb.rpc('save_fund_plan', {
      p_uid: userId, p_month: month, p_total_assets: input.totalAssets,
      p_investment_percent: input.investmentPercent, p_investment_amount: invest,
      p_allocations: normalizedAllocations,
    });
    if (error) throw error;
    if (!data) return NextResponse.json({ error: '本月计划已确认或达到两次编辑上限' }, { status: 409 });
    return NextResponse.json({ plan: data });
  } catch (error) {
    return safeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });
    const body = await request.json() as { action?: string; month?: string; rollover?: unknown; week?: string; checked?: boolean };
    if (body.action === 'confirm') {
      if (!monthSchema.safeParse(body.month).success) return NextResponse.json({ error: '月份格式错误' }, { status: 400 });
      const { data, error } = await getSupabase().from('fund_plans').update({ confirmed: true, updated_at: new Date().toISOString() }).eq('uid', userId).eq('month', `${body.month}-01`).not('allocations', 'is', null).select('*').single();
      if (error) throw error;
      return NextResponse.json({ plan: data });
    }
    if (body.action === 'weekly-checkin') {
      const parsed = z.object({ month: monthSchema, week: z.string().max(12), checked: z.boolean() }).safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: '周检查信息无效' }, { status: 400 });
      const sb = getSupabase();
      const { data: row, error: readError } = await sb.from('fund_plans').select('weekly_checkin').eq('uid', userId).eq('month', `${parsed.data.month}-01`).single();
      if (readError) throw readError;
      const checks = { ...(row.weekly_checkin ?? {}), [parsed.data.week]: parsed.data.checked };
      const { data, error } = await sb.from('fund_plans').update({ weekly_checkin: checks, updated_at: new Date().toISOString() }).eq('uid', userId).eq('month', `${parsed.data.month}-01`).select('*').single();
      if (error) throw error;
      return NextResponse.json({ plan: data });
    }
    if (body.action === 'rollover') {
      const parsed = rolloverSchema.safeParse(body.rollover);
      if (!parsed.success) return NextResponse.json({ error: '结余转入信息无效' }, { status: 400 });
      const r = parsed.data;
      const sb = getSupabase();
      const { data: source, error: readError } = await sb.from('fund_plans').select('*').eq('uid', userId).eq('month', `${r.month}-01`).maybeSingle();
      if (readError) throw readError;
      if (!source) return NextResponse.json({ error: '找不到上月计划' }, { status: 404 });
      if (source.rollover) return NextResponse.json({ error: '上月结余已处理' }, { status: 409 });
      const nextMonth = new Date(`${r.month}-01T12:00:00Z`);
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
      const nextKey = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}`;
      type RolloverAllocation = { id: string; name: string; percent: number; amount: number };
      let nextAllocations: RolloverAllocation[] = [];
      let nextAssets = Number(source.total_assets);
      const { data: next, error: nextReadError } = await sb.from('fund_plans').select('*').eq('uid', userId).eq('month', `${nextKey}-01`).maybeSingle();
      if (nextReadError) throw nextReadError;
      nextAllocations = (next?.allocations ?? []) as RolloverAllocation[];
      nextAssets = Number(next?.total_assets ?? source.total_assets);
      if (next?.confirmed) return NextResponse.json({ error: '下月资金计划已确认，不能再调整结余分配' }, { status: 409 });
      const investmentPercent = Number(next?.investment_percent ?? 0);
      const oldAllocationAmounts = nextAllocations.map((item) => ({ ...item, amount: Number(item.amount) || Math.round(nextAssets * item.percent) / 100 }));
      nextAssets = Math.round((nextAssets + r.amount) * 100) / 100;
      const target = oldAllocationAmounts.find((item) => item.id === r.allocationId || item.name === r.allocationName);
      if (target) target.amount = Math.round((target.amount + r.amount) * 100) / 100;
      else oldAllocationAmounts.push({ id: r.allocationId, name: r.allocationName, amount: r.amount, percent: 0 });
      nextAllocations = oldAllocationAmounts.map((item) => ({ ...item, percent: nextAssets > 0 ? Math.round((item.amount / nextAssets) * 10000) / 100 : 0 }));
      const investmentAmount = Math.round(nextAssets * investmentPercent) / 100;
      if (investmentPercent + nextAllocations.reduce((sum, item) => sum + item.percent, 0) > 100.005) {
        return NextResponse.json({ error: '结余加入后会使下月分配超过总资产，请先调整下月计划' }, { status: 409 });
      }
      const rollover = { ...r, appliedToMonth: nextKey };
      const { data: applied, error: applyError } = await sb.rpc('apply_fund_rollover', {
        p_uid: userId, p_month: `${r.month}-01`, p_rollover: rollover,
        p_next: { month: `${nextKey}-01`, total_assets: nextAssets, investment_percent: investmentPercent, investment_amount: investmentAmount, allocations: nextAllocations, edit_count: Number(next?.edit_count ?? 0), confirmed: Boolean(next?.confirmed) },
      });
      if (applyError) throw applyError;
      if (!applied) return NextResponse.json({ error: '上月结余已处理' }, { status: 409 });
      return NextResponse.json({ success: true, appliedToMonth: nextKey });
    }
    return NextResponse.json({ error: '未知操作' }, { status: 400 });
  } catch (error) {
    return safeError(error);
  }
}
