'use client';

import { useCallback, useEffect, useState } from 'react';
import { BellRing, Check, CircleAlert, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { api } from '@/lib/api';

type Allocation = { id: string; name: string; percent: number };
type Plan = {
  total_assets: string | number; investment_percent: string | number; investment_amount: string | number;
  allocations: Allocation[]; edit_count: number; confirmed: boolean; rollover: unknown;
  weekly_checkin: Record<string, boolean>;
};
const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const num = (value: unknown) => { const result = Number(value); return Number.isFinite(result) ? result : 0; };
const cents = (value: number) => Math.round(value * 100) / 100;
function weekKey(date: Date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${Math.ceil((((d.getTime() - first.getTime()) / 86400000) + 1) / 7)}`;
}

export function FundPlanCard({ accountId }: { accountId: number }) {
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [totalAssets, setTotalAssets] = useState('');
  const [investmentPercent, setInvestmentPercent] = useState('');
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [newName, setNewName] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [monthlyLossUsd, setMonthlyLossUsd] = useState(0);
  const [rate, setRate] = useState<number | null>(null);
  const [rateUpdatedAt, setRateUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const assets = num(totalAssets);
  const investPercent = num(investmentPercent);
  const investmentAmount = cents(assets * investPercent / 100);
  const allocationPercent = allocations.reduce((sum, item) => sum + num(item.percent), 0);
  const unusedPercent = cents(100 - investPercent - allocationPercent);
  const unusedAmount = cents(assets * unusedPercent / 100);
  const lossCny = rate ? cents(monthlyLossUsd * rate) : null;
  const limitReached = lossCny !== null && investmentAmount > 0 && lossCny >= investmentAmount;
  const currentWeek = weekKey(new Date());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [result, fx] = await Promise.all([api.fundPlans.get(month, accountId), api.exchangeRate.usdCny()]);
      setPlan(result.plan as unknown as Plan | null);
      setMonthlyLossUsd(result.monthlyLossUsd);
      setRate(fx.rate);
      setRateUpdatedAt(fx.updatedAt);
      if (result.plan) {
        setTotalAssets(String(result.plan.total_assets));
        setInvestmentPercent(String(result.plan.investment_percent));
        setAllocations(result.plan.allocations.map((item) => ({ id: item.id, name: item.name, percent: item.percent })));
      } else {
        setTotalAssets(''); setInvestmentPercent(''); setAllocations([]);
      }
    } catch (error) {
      setPlan(null);
      toast.error(error instanceof Error ? error.message : '资金计划或汇率加载失败');
    } finally { setLoading(false); }
  }, [month, accountId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (plan && plan.weekly_checkin?.[currentWeek] === undefined) toast.info('本周资金规划待确认');
  }, [plan, currentWeek]);

  const savePlan = async () => {
    if (!totalAssets.trim() || !investmentPercent.trim() || assets < 0 || investPercent < 0 || investPercent > 100) {
      toast.error('请填写有效的人民币总资产和投资比例'); return;
    }
    if (investPercent + allocationPercent > 100.000001) { toast.error('投资与自定义分配比例合计不能超过 100%'); return; }
    setSaving(true);
    try {
      const result = await api.fundPlans.save({ month, totalAssets: assets, investmentPercent: investPercent, allocations });
      setPlan(result.plan as unknown as Plan); toast.success('人民币资金规划已保存');
    } catch (error) { toast.error(error instanceof Error ? error.message : '保存计划失败'); }
    finally { setSaving(false); }
  };

  const confirmPlan = async () => {
    try { const result = await api.fundPlans.confirm(month); setPlan(result.plan as unknown as Plan); toast.success('已确认本月资金用度'); }
    catch (error) { toast.error(error instanceof Error ? error.message : '确认失败'); }
  };

  const checkIn = async (checked: boolean) => {
    try {
      const result = await api.fundPlans.setWeeklyCheckin(month, currentWeek, checked);
      setPlan(result.plan as unknown as Plan);
      toast.success('本周执行情况已保存');
    } catch (error) { toast.error(error instanceof Error ? error.message : '周检查保存失败'); }
  };

  const addAllocation = () => {
    const name = newName.trim();
    if (!name) return;
    if (allocations.length >= 20 || allocations.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      toast.error('名称不能重复，最多添加 20 项'); return;
    }
    setAllocations((items) => [...items, { id: crypto.randomUUID(), name, percent: 0 }]); setNewName('');
  };

  const editable = !plan || (!plan.confirmed && plan.edit_count < 2);
  return (
    <Card className="overflow-hidden border-border bg-card text-card-foreground shadow-xl">
      <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-money"/><h2 className="text-lg font-semibold">人民币资金规划</h2></div>
          <p className="mt-1 text-xs text-muted-foreground">投资额度是本月预计亏损上限；与所选交易账户联动，仅提醒，不拦截交易录入。</p>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="fund-plan-month" className="sr-only">月份</Label>
          <Input id="fund-plan-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="num w-40 border-input bg-background text-foreground"/>
          <span className="whitespace-nowrap text-xs text-muted-foreground">编辑 {plan?.edit_count ?? 0}/2</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? <div className="h-24 animate-pulse rounded-lg bg-muted"/> : <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-border bg-background/70 p-3">
              <Label htmlFor="plan-assets" className="text-foreground/85">总资产（人民币）</Label>
              <Input id="plan-assets" type="number" min="0" step="0.01" value={totalAssets} disabled={!editable} onChange={(event) => setTotalAssets(event.target.value)} className="num mt-1 border-input bg-card text-lg font-semibold text-money" placeholder="填写总资产"/>
            </div>
            <div className="rounded-xl border border-up/50 bg-up/10 p-3">
              <Label htmlFor="plan-invest-percent" className="text-up">每月投资 / 预计亏损上限</Label>
              <div className="mt-1 flex items-center gap-2"><Input id="plan-invest-percent" type="number" min="0" max="100" step="0.1" value={investmentPercent} disabled={!editable} onChange={(event) => setInvestmentPercent(event.target.value)} className="num border-up/40 bg-background text-lg font-bold text-up" placeholder="比例"/><span className="font-bold text-up">%</span></div>
              <div className="num money-value mt-1 text-3xl font-black tracking-tight text-up sm:text-4xl">¥{investmentAmount.toFixed(2)}</div>
              <div className="mt-1 text-[10px] text-up/70">总资产的 {investPercent.toFixed(1)}%</div>
            </div>
            <div className="rounded-xl border border-border bg-background/70 p-3"><div className="text-xs text-muted-foreground">自定义分配合计 <span className="text-[10px] text-muted-foreground/70">{cents(allocationPercent)}%</span></div><div className="num money-value mt-2 text-2xl font-extrabold text-money sm:text-3xl">¥{cents(assets * allocationPercent / 100).toFixed(2)}</div></div>
            <div className="rounded-xl border border-border bg-background/70 p-3"><div className="text-xs text-muted-foreground">未分配资产 <span className="text-[10px] text-muted-foreground/70">{unusedPercent.toFixed(2)}%</span></div><div className={`num money-value mt-2 text-2xl font-extrabold sm:text-3xl ${unusedPercent < -0.00001 ? 'text-down' : 'text-sky-300'}`}>¥{unusedAmount.toFixed(2)}</div></div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {allocations.map((item) => {
              const amount = cents(assets * item.percent / 100);
              return <div key={item.id} className="flex items-end gap-2 rounded-lg border border-border bg-background/70 p-2.5">
                <div className="min-w-0 flex-1"><div className="flex items-baseline justify-between gap-2"><Label htmlFor={`allocation-${item.id}`} className="truncate text-xs text-foreground/85">{item.name}</Label><span className="num money-value text-xl font-extrabold text-money sm:text-2xl">¥{amount.toFixed(2)}</span></div><div className="mt-1 flex items-center gap-2"><Input id={`allocation-${item.id}`} type="number" min="0" max="100" step="0.1" value={item.percent} disabled={!editable} onChange={(event) => setAllocations((items) => items.map((current) => current.id === item.id ? { ...current, percent: num(event.target.value) } : current))} className="num h-7 max-w-24 border-input bg-card text-xs text-muted-foreground"/><span className="text-[10px] text-muted-foreground">占总资产比例 %</span></div></div>
                <Button variant="ghost" size="icon" disabled={!editable} aria-label={`删除${item.name}`} onClick={() => setAllocations((items) => items.filter((current) => current.id !== item.id))}><Trash2 className="h-4 w-4"/></Button>
              </div>;
            })}
            {editable && allocations.length < 20 && <div className="flex items-end gap-2 rounded-lg border border-dashed border-border bg-background/70 p-2.5"><div className="min-w-0 flex-1"><Label htmlFor="allocation-new" className="text-xs text-foreground/85">自定义项目名称</Label><Input id="allocation-new" value={newName} maxLength={32} onChange={(event) => setNewName(event.target.value)} placeholder="例如：房租、储蓄" className="mt-1 border-input bg-card text-foreground" onKeyDown={(event) => event.key === 'Enter' && addAllocation()}/></div><Button type="button" variant="outline" onClick={addAllocation}><Plus className="h-4 w-4"/>添加</Button></div>}
          </div>

          <div className={`flex items-start gap-2 rounded-lg border px-3 py-3 text-sm ${limitReached ? 'border-down/60 bg-down/10 text-down' : 'border-border bg-background/70 text-foreground'}`}>
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/>
            <div className="min-w-0 flex-1"><div className="font-semibold">{limitReached ? '本月不可再投资：已达到预计亏损上限' : '交易账户本月累计亏损'}</div><div className="mt-1 text-xs text-muted-foreground"><span className="money-value text-sm text-money">USD {monthlyLossUsd.toFixed(2)}</span> × 汇率 {rate?.toFixed(4) ?? '获取中'} = <span className="money-value text-sm text-money">{lossCny === null ? '—' : `¥${lossCny.toFixed(2)}`}</span> / <span className="money-value text-sm text-up">¥{investmentAmount.toFixed(2)}</span> 投资额度</div><div className="mt-1 text-[11px] text-muted-foreground">按所选账户已平仓交易的本月净亏损计算；汇率每小时缓存{rateUpdatedAt ? ` · 更新于 ${rateUpdatedAt}` : ''}。该提示不限制交易记录。</div></div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/70 p-3 text-sm"><div className="flex items-center gap-2"><BellRing className="h-4 w-4 text-money"/><span>本周是否按资金计划执行？</span></div><div className="flex gap-2"><Button size="sm" variant={plan?.weekly_checkin?.[currentWeek] === true ? 'secondary' : 'outline'} disabled={!plan} onClick={() => void checkIn(true)}>按计划</Button><Button size="sm" variant={plan?.weekly_checkin?.[currentWeek] === false ? 'secondary' : 'outline'} disabled={!plan} onClick={() => void checkIn(false)}>未完全按计划</Button></div></div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">比例基数均为人民币总资产；投资比例 + 自定义分配不得超过 100%。</span><div className="flex gap-2">{editable && <Button onClick={() => void savePlan()} disabled={saving || unusedPercent < -0.00001}><Save className="h-4 w-4"/>{saving ? '保存中' : '保存计划'}</Button>}<Button variant={plan?.confirmed ? 'secondary' : 'outline'} disabled={!plan || plan.confirmed} onClick={() => void confirmPlan()}><Check className="h-4 w-4"/>{plan?.confirmed ? '本月已确认' : '确认本月用度'}</Button></div></div>
        </>}
      </CardContent>
    </Card>
  );
}
