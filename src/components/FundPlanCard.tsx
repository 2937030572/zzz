'use client';

import { useCallback, useEffect, useState } from 'react';
import { BellRing, Check, CircleAlert, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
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
  const [rolloverAmount, setRolloverAmount] = useState('');
  const [rolloverAllocationId, setRolloverAllocationId] = useState('');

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

  const applyRollover = async () => {
    const amount = num(rolloverAmount);
    if (!plan || amount <= 0 || amount > assets) { toast.error('结余金额须大于零且不能超过本月总资产'); return; }
    if (!rolloverAllocationId) { toast.error('请选择结余转入的自定义分配项'); return; }
    try {
      const target = allocations.find((item) => item.id === rolloverAllocationId);
      await api.fundPlans.rollover({ month, amount, allocationId: rolloverAllocationId, allocationName: target?.name ?? '' });
      await load(); setRolloverAmount(''); toast.success('结余已并入下月分配');
    } catch (error) { toast.error(error instanceof Error ? error.message : '结余转入失败'); }
  };

  const editable = !plan || (!plan.confirmed && plan.edit_count < 2);
  return (
    <Card className="overflow-hidden border-zinc-700 bg-black text-white shadow-xl">
      <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-amber-400"/><h2 className="text-lg font-semibold">人民币资金规划</h2></div>
          <p className="mt-1 text-xs text-zinc-400">投资额度是本月预计亏损上限；与所选交易账户联动，仅提醒，不拦截交易录入。</p>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="fund-plan-month" className="sr-only">月份</Label>
          <Input id="fund-plan-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="num w-40 border-zinc-700 bg-zinc-950 text-white"/>
          <span className="whitespace-nowrap text-xs text-zinc-400">编辑 {plan?.edit_count ?? 0}/2</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? <div className="h-24 animate-pulse rounded-lg bg-zinc-900"/> : <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-zinc-700 bg-zinc-950 p-3">
              <Label htmlFor="plan-assets" className="text-zinc-300">总资产（人民币）</Label>
              <Input id="plan-assets" type="number" min="0" step="0.01" value={totalAssets} disabled={!editable} onChange={(event) => setTotalAssets(event.target.value)} className="num mt-1 border-zinc-700 bg-black text-lg font-semibold text-white" placeholder="填写总资产"/>
            </div>
            <div className="rounded-xl border border-emerald-500/60 bg-emerald-950/50 p-3">
              <Label htmlFor="plan-invest-percent" className="text-emerald-200">每月投资 / 预计亏损上限</Label>
              <div className="mt-1 flex items-center gap-2"><Input id="plan-invest-percent" type="number" min="0" max="100" step="0.1" value={investmentPercent} disabled={!editable} onChange={(event) => setInvestmentPercent(event.target.value)} className="num border-emerald-800 bg-black text-lg font-bold text-emerald-300" placeholder="比例"/><span className="font-bold text-emerald-300">%</span></div>
              <div className="num mt-1 text-xl font-black text-emerald-300">¥{investmentAmount.toFixed(2)}</div>
            </div>
            <div className="rounded-xl border border-zinc-700 bg-zinc-950 p-3"><div className="text-xs text-zinc-400">自定义分配合计</div><div className="num mt-2 text-lg font-bold text-white">¥{cents(assets * allocationPercent / 100).toFixed(2)} <span className="text-sm text-zinc-400">({cents(allocationPercent)}%)</span></div></div>
            <div className="rounded-xl border border-zinc-700 bg-zinc-950 p-3"><div className="text-xs text-zinc-400">未分配资产</div><div className={`num mt-2 text-lg font-bold ${unusedPercent < -0.00001 ? 'text-red-400' : 'text-white'}`}>¥{unusedAmount.toFixed(2)} <span className="text-sm text-zinc-400">({unusedPercent.toFixed(2)}%)</span></div></div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {allocations.map((item) => {
              const amount = cents(assets * item.percent / 100);
              return <div key={item.id} className="flex items-end gap-2 rounded-lg border border-zinc-700 bg-zinc-950 p-2.5">
                <div className="min-w-0 flex-1"><Label htmlFor={`allocation-${item.id}`} className="text-xs text-zinc-300">{item.name} · ¥{amount.toFixed(2)}</Label><div className="mt-1 flex items-center gap-2"><Input id={`allocation-${item.id}`} type="number" min="0" max="100" step="0.1" value={item.percent} disabled={!editable} onChange={(event) => setAllocations((items) => items.map((current) => current.id === item.id ? { ...current, percent: num(event.target.value) } : current))} className="num border-zinc-700 bg-black text-white"/><span className="text-zinc-300">%</span></div></div>
                <Button variant="ghost" size="icon" disabled={!editable} aria-label={`删除${item.name}`} onClick={() => setAllocations((items) => items.filter((current) => current.id !== item.id))}><Trash2 className="h-4 w-4"/></Button>
              </div>;
            })}
            {editable && allocations.length < 20 && <div className="flex items-end gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 p-2.5"><div className="min-w-0 flex-1"><Label htmlFor="allocation-new" className="text-xs text-zinc-300">自定义项目名称</Label><Input id="allocation-new" value={newName} maxLength={32} onChange={(event) => setNewName(event.target.value)} placeholder="例如：房租、储蓄" className="mt-1 border-zinc-700 bg-black text-white" onKeyDown={(event) => event.key === 'Enter' && addAllocation()}/></div><Button type="button" variant="outline" onClick={addAllocation}><Plus className="h-4 w-4"/>添加</Button></div>}
          </div>

          <div className={`flex items-start gap-2 rounded-lg border px-3 py-3 text-sm ${limitReached ? 'border-red-500/60 bg-red-950/60 text-red-300' : 'border-zinc-700 bg-zinc-950 text-zinc-200'}`}>
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/>
            <div className="min-w-0 flex-1"><div className="font-semibold">{limitReached ? '本月不可再投资：已达到预计亏损上限' : '交易账户本月累计亏损'}</div><div className="mt-1 text-xs text-zinc-400">USD {monthlyLossUsd.toFixed(2)} × 汇率 {rate?.toFixed(4) ?? '获取中'} = {lossCny === null ? '—' : `¥${lossCny.toFixed(2)}`} / ¥{investmentAmount.toFixed(2)} 投资额度</div><div className="mt-1 text-[11px] text-zinc-500">按所选账户已平仓交易的本月净亏损计算；汇率每小时缓存{rateUpdatedAt ? ` · 更新于 ${rateUpdatedAt}` : ''}。该提示不限制交易记录。</div></div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-700 bg-zinc-950 p-3 text-sm"><div className="flex items-center gap-2"><BellRing className="h-4 w-4 text-amber-300"/><span>本周是否按资金计划执行？</span></div><div className="flex gap-2"><Button size="sm" variant={plan?.weekly_checkin?.[currentWeek] === true ? 'secondary' : 'outline'} disabled={!plan} onClick={() => void checkIn(true)}>按计划</Button><Button size="sm" variant={plan?.weekly_checkin?.[currentWeek] === false ? 'secondary' : 'outline'} disabled={!plan} onClick={() => void checkIn(false)}>未完全按计划</Button></div></div>

          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-zinc-700 bg-zinc-950 p-3"><div className="min-w-32 flex-1"><Label htmlFor="rollover-amount" className="text-xs text-zinc-300">月底实际结余（人民币）</Label><Input id="rollover-amount" type="number" min="0" step="0.01" value={rolloverAmount} onChange={(event) => setRolloverAmount(event.target.value)} className="num mt-1 border-zinc-700 bg-black text-white" placeholder="填写实际剩余金额"/></div><Select value={rolloverAllocationId} onValueChange={setRolloverAllocationId}><SelectTrigger className="w-52 border-zinc-700 bg-black text-white"><SelectValue placeholder="转入自定义分配项"/></SelectTrigger><SelectContent>{allocations.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select><Button variant="outline" disabled={!plan || Boolean(plan.rollover) || allocations.length === 0} onClick={() => void applyRollover()}>转入下月</Button></div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3"><span className="text-xs text-zinc-400">比例基数均为人民币总资产；投资比例 + 自定义分配不得超过 100%。</span><div className="flex gap-2">{editable && <Button onClick={() => void savePlan()} disabled={saving || unusedPercent < -0.00001}><Save className="h-4 w-4"/>{saving ? '保存中' : '保存计划'}</Button>}<Button variant={plan?.confirmed ? 'secondary' : 'outline'} disabled={!plan || plan.confirmed} onClick={() => void confirmPlan()}><Check className="h-4 w-4"/>{plan?.confirmed ? '本月已确认' : '确认本月用度'}</Button></div></div>
        </>}
      </CardContent>
    </Card>
  );
}
