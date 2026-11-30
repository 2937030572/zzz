import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getSupabase, toPublicError } from '@/lib/supabase';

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
  addTo: z.enum(['living', 'savings']),
  amount: z.number().finite().min(0).max(1_000_000_000),
  livingName: z.string().max(32).optional(),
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
    if (!monthSchema.safeParse(month).success) return NextResponse.json({ error: '月份格式错误' }, { status: 400 });
    const { data, error } = await getSupabase().from('fund_plans').select('*').eq('uid', userId).eq('month', `${month}-01`).maybeSingle();
    if (error) throw error;
    return NextResponse.json({ plan: data });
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
    const { data: previous, error: readError } = await sb.from('fund_plans').select('id, edit_count, confirmed').eq('uid', userId).eq('month', month).maybeSingle();
    if (readError) throw readError;
    if (previous?.confirmed) return NextResponse.json({ error: '本月计划已确认，不能继续编辑' }, { status: 409 });
    if (previous && previous.edit_count >= 2) return NextResponse.json({ error: '本月计划已达到两次编辑上限' }, { status: 409 });
    const normalizedAllocations = input.allocations.map((item) => ({ ...item, amount: Math.round(input.totalAssets * item.percent) / 100 }));
    const { data, error } = await sb.from('fund_plans').upsert({
      uid: userId, month, total_assets: input.totalAssets, investment_percent: input.investmentPercent,
      investment_amount: invest, allocations: normalizedAllocations,
      edit_count: (previous?.edit_count ?? -1) + 1, confirmed: false, updated_at: new Date().toISOString(),
    }, { onConflict: 'uid,month' }).select('*').single();
    if (error) throw error;
    return NextResponse.json({ plan: data });
  } catch (error) {
    return safeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const userId = await uid();
    if (!userId) return NextResponse.json({ error: '用户标识尚未初始化，请刷新页面重试' }, { status: 409 });
    const body = await request.json() as { action?: string; month?: string; rollover?: unknown };
    if (body.action === 'confirm') {
      if (!monthSchema.safeParse(body.month).success) return NextResponse.json({ error: '月份格式错误' }, { status: 400 });
      const { data, error } = await getSupabase().from('fund_plans').update({ confirmed: true, updated_at: new Date().toISOString() }).eq('uid', userId).eq('month', `${body.month}-01`).not('allocations', 'is', null).select('*').single();
      if (error) throw error;
      return NextResponse.json({ plan: data });
    }
    if (body.action === 'budget-loss') {
      const parsed = z.object({ month: monthSchema, amount: z.number().finite().min(0).max(1_000_000_000) }).safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: '预算损失金额无效' }, { status: 400 });
      const { data, error } = await getSupabase().from('fund_plans').update({ budget_loss: parsed.data.amount, updated_at: new Date().toISOString() }).eq('uid', userId).eq('month', `${parsed.data.month}-01`).select('*').single();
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
      const investmentPercent = Number(next?.investment_percent ?? 0);
      const investmentAmount = Number(next?.investment_amount ?? Math.round(nextAssets * investmentPercent) / 100);
      if (r.addTo === 'living') {
        const name = r.livingName?.trim() || '生活费';
        const existing = nextAllocations.find((a) => a.name === name);
        if (existing) existing.amount = Math.round((Number(existing.amount) + r.amount) * 100) / 100;
        else nextAllocations.push({ id: crypto.randomUUID(), name, amount: r.amount, percent: 0 });
        nextAllocations = nextAllocations.map((item) => ({ ...item, percent: nextAssets > 0 ? Math.round((Number(item.amount) / nextAssets) * 10000) / 100 : 0 }));
      } else {
        const saving = nextAllocations.find((a) => a.name === '总存款');
        if (saving) saving.amount = Math.round((Number(saving.amount) + r.amount) * 100) / 100;
        else nextAllocations.push({ id: crypto.randomUUID(), name: '总存款', amount: r.amount, percent: 0 });
        nextAllocations = nextAllocations.map((item) => ({ ...item, percent: nextAssets > 0 ? Math.round((Number(item.amount) / nextAssets) * 10000) / 100 : 0 }));
      }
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
