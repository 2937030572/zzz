'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BellRing, Check, CircleAlert, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Money } from './primitives';

type Allocation = { id: string; name: string; percent: number };
type Plan = {
  total_assets: string | number; investment_percent: string | number; investment_amount: string | number;
  allocations: Allocation[]; edit_count: number; confirmed: boolean; rollover: unknown; budget_loss: number | string; weekly_checkin: Record<string, boolean>;
};
const keyFor = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const money = (v: unknown) => Number(v) || 0;
const round2 = (v: number) => Math.round(v * 100) / 100;
const DEFAULT_ALLOCATIONS: Allocation[] = [
  { id: 'living', name: '生活费', percent: 0 },
  { id: 'savings', name: '总存款', percent: 0 },
];

export function FundPlanCard() {
  const [month, setMonth] = useState(() => keyFor(new Date()));
  const [totalAssets, setTotalAssets] = useState('');
  const [percent, setPercent] = useState('');
  const [allocations, setAllocations] = useState<Allocation[]>(DEFAULT_ALLOCATIONS);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rolloverAmount, setRolloverAmount] = useState('');
  const [budgetLossInput, setBudgetLossInput] = useState('0');
  const [rolloverTarget, setRolloverTarget] = useState<'living' | 'savings'>('living');
  const [newName, setNewName] = useState('');
  const invest = useMemo(() => round2((money(totalAssets) * money(percent)) / 100), [totalAssets, percent]);
  const allocationAmounts = useMemo(() => allocations.map((a) => ({ ...a, amount: round2(money(totalAssets) * money(a.percent) / 100) })), [allocations, totalAssets]);
  const allocatedPercent = useMemo(() => round2(allocations.reduce((sum, a) => sum + money(a.percent), 0)), [allocations]);
  const allocated = round2(money(totalAssets) * allocatedPercent / 100);
  const unallocatedPercent = round2(100 - money(percent) - allocatedPercent);
  const unallocated = round2(money(totalAssets) * unallocatedPercent / 100);
  const lossLimit = round2(invest * 0.1);
  const monthLoss = money(budgetLossInput);
  const thisWeek = `${new Date().getFullYear()}-W${getWeek(new Date())}`;
  const reachedLimit = lossLimit > 0 && monthLoss >= lossLimit;

  const load = useCallback(async (target: string) => {
    setLoading(true);
    try {
      const { plan: remote } = await api.fundPlans.get(target);
      setPlan(remote as unknown as Plan | null);
      if (remote) {
        setTotalAssets(String(remote.total_assets));
        setPercent(String(remote.investment_percent));
        setAllocations((remote.allocations ?? []).map((a) => ({ id: a.id, name: a.name, percent: money(a.percent) })));
        setBudgetLossInput(String(remote.budget_loss ?? 0));
      } else {
        setTotalAssets(''); setPercent(''); setAllocations(DEFAULT_ALLOCATIONS);
        setBudgetLossInput('0');
      }
    } catch (error) {
      setPlan(null);
      toast.error(error instanceof Error ? error.message : '读取资金计划失败');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(month), 0);
    return () => window.clearTimeout(timer);
  }, [load, month]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (plan && plan.weekly_checkin?.[thisWeek] === undefined) toast.info('请确认本周资金规划执行情况');
  }, [month, plan, thisWeek]);

  const savePlan = async () => {
    const total = money(totalAssets); const pct = money(percent);
    if (!totalAssets || !percent || pct < 0 || pct > 100) { toast.error('请填写有效的总资产与投资比例（0–100%）'); return; }
    if (pct + allocatedPercent > 100.005) { toast.error('投资比例与其他分配比例合计不能超过 100%'); return; }
    setSaving(true);
    try {
      const result = await api.fundPlans.save({ month, totalAssets: total, investmentPercent: pct, allocations });
      setPlan(result.plan as unknown as Plan); toast.success('本月资金规划已保存');
    } catch (error) { toast.error(error instanceof Error ? error.message : '保存计划失败'); }
    finally { setSaving(false); }
  };

  const confirmPlan = async () => {
    try { const result = await api.fundPlans.confirm(month); setPlan(result.plan as unknown as Plan); toast.success('已确认本月资金用度'); }
    catch (error) { toast.error(error instanceof Error ? error.message : '确认失败'); }
  };

  const saveBudgetLoss = async (value: string) => {
    setBudgetLossInput(value);
    if (!plan) return;
    try {
      const result = await api.fundPlans.setBudgetLoss(month, money(value));
      setPlan(result.plan as unknown as Plan);
    } catch (error) { toast.error(error instanceof Error ? error.message : '预算损失保存失败'); }
  };
  const saveWeeklyCheckin = async (checked: boolean) => {
    try {
      const result = await api.fundPlans.setWeeklyCheckin(month, thisWeek, checked);
      setPlan(result.plan as unknown as Plan);
    } catch (error) { toast.error(error instanceof Error ? error.message : '周检查保存失败'); }
  };

  const addAllocation = () => {
    const name = newName.trim();
    if (!name) return;
    if (allocations.length >= 20 || allocations.some((a) => a.name.toLowerCase() === name.toLowerCase())) { toast.error('分配项目不能重复，最多 20 项'); return; }
    setAllocations((prev) => [...prev, { id: crypto.randomUUID(), name, percent: 0 }]); setNewName('');
  };

  const applyRollover = async () => {
    const amount = money(rolloverAmount);
    if (!plan || amount <= 0 || amount > money(totalAssets) + 0.005) { toast.error('实际结余必须大于零且不超过本月总资产'); return; }
    try {
      await api.fundPlans.rollover({ month, addTo: rolloverTarget, amount, livingName: '生活费' });
      await load(month); toast.success('结余已记入下月规划');
    } catch (error) { toast.error(error instanceof Error ? error.message : '结余处理失败'); }
  };

  const editable = !plan || (!plan.confirmed && plan.edit_count < 2);
  return <Card className="overflow-hidden border-zinc-700 bg-black text-white shadow-xl">
    <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div><div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-amber-600"/><h2 className="text-lg font-semibold">独立资金规划与风控</h2></div><p className="mt-1 text-xs text-muted-foreground">仅用于个人预算，不关联交易记录或交易盈亏</p></div>
      <div className="flex items-center gap-2"><Label htmlFor="plan-month" className="sr-only">计划月份</Label><Input id="plan-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="num w-40 bg-background"/><span className="text-xs text-muted-foreground">编辑 {plan?.edit_count ?? 0}/2 次</span></div>
    </CardHeader>
    <CardContent className="space-y-4">
      {loading ? <div className="h-24 animate-pulse rounded-lg bg-muted/50"/> : <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-zinc-700 bg-zinc-950 p-3"><Label htmlFor="plan-assets" className="text-zinc-300">总资产（所有资金总额）</Label><Input id="plan-assets" type="number" min="0" step="0.01" value={totalAssets} disabled={!editable} onChange={(e) => setTotalAssets(e.target.value)} className="num mt-1 border-zinc-700 bg-black text-lg font-semibold text-white" placeholder="填写总资产"/></div>
          <div className="rounded-xl border border-emerald-500/60 bg-emerald-950/50 p-3"><Label htmlFor="plan-percent" className="text-emerald-200">可投资比例</Label><div className="mt-1 flex items-center gap-2"><Input id="plan-percent" type="number" min="0" max="100" step="0.1" value={percent} disabled={!editable} onChange={(e) => setPercent(e.target.value)} className="num border-emerald-800 bg-black text-lg font-bold text-emerald-300" placeholder="例如 20"/><span className="text-lg font-bold text-emerald-300">%</span></div><div className="num mt-1 text-xl font-black text-emerald-300"><Money value={invest} decimals={2}/></div></div>
          <div className="rounded-xl border border-zinc-700 bg-zinc-950 p-3"><div className="text-xs text-zinc-400">其他分配</div><div className="num mt-2 text-lg font-bold text-white"><Money value={allocated}/></div><div className="mt-1 text-xs text-zinc-400">生活费、存款及自定义项目</div></div>
          <div className="rounded-xl border border-zinc-700 bg-zinc-950 p-3"><div className="text-xs text-zinc-400">未分配（{unallocatedPercent}%）</div><div className={`num mt-2 text-lg font-bold ${unallocated < -0.005 ? 'text-red-400' : 'text-white'}`}><Money value={unallocated}/></div><div className="mt-1 text-xs text-zinc-400">总资产减去投资和其他分配</div></div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {allocationAmounts.map((item) => <div key={item.id} className="flex items-end gap-2 rounded-lg border border-zinc-700 bg-zinc-950 p-2.5"><div className="min-w-0 flex-1"><Label htmlFor={`allocation-${item.id}`} className="text-xs text-zinc-300">{item.name} · <Money value={item.amount}/> </Label><div className="mt-1 flex items-center gap-2"><Input id={`allocation-${item.id}`} type="number" min="0" max="100" step="0.1" value={item.percent} disabled={!editable} onChange={(e) => setAllocations((prev) => prev.map((a) => a.id === item.id ? { ...a, percent: money(e.target.value) } : a))} className="num border-zinc-700 bg-black text-white"/><span className="text-zinc-300">%</span></div></div>{!['living','savings'].includes(item.id) && <Button variant="ghost" size="icon" disabled={!editable} aria-label={`删除${item.name}`} onClick={() => setAllocations((prev) => prev.filter((a) => a.id !== item.id))}><Trash2 className="h-4 w-4"/></Button>}</div>)}
          {editable && allocations.length < 20 && <div className="flex items-end gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 p-2.5"><div className="flex-1"><Label htmlFor="allocation-new" className="text-xs text-zinc-300">新增分配项目</Label><Input id="allocation-new" value={newName} maxLength={32} onChange={(e) => setNewName(e.target.value)} placeholder="例如：保险" className="mt-1 border-zinc-700 bg-black text-white" onKeyDown={(e) => e.key === 'Enter' && addAllocation()}/></div><Button type="button" variant="outline" onClick={addAllocation}><Plus className="h-4 w-4"/>添加</Button></div>}
        </div>
        <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${reachedLimit ? 'border-red-500/50 bg-red-950/60 text-red-300' : 'border-zinc-700 bg-zinc-950 text-zinc-200'}`}><CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/><div>本月预算亏损：<strong className="num">{monthLoss.toFixed(2)}</strong> / {lossLimit.toFixed(2)} <span className="text-zinc-400">（投资额度的 10% 风险线）</span>{reachedLimit && <strong> · 已达到本月规划风险线</strong>}</div></div>
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-zinc-700 bg-zinc-950 p-3"><div className="min-w-32 flex-1"><Label className="text-xs text-zinc-300">本月独立预算损失（不读取交易）</Label><Input type="number" min="0" step="0.01" value={budgetLossInput} onChange={(e) => void saveBudgetLoss(e.target.value)} className="num mt-1 border-zinc-700 bg-black text-white" placeholder="输入预算损失"/></div></div>
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3"><div className="min-w-32 flex-1"><Label htmlFor="rollover-amount" className="text-xs">月底结余金额</Label><Input id="rollover-amount" type="number" min="0" step="0.01" value={rolloverAmount} onChange={(e) => setRolloverAmount(e.target.value)} className="num mt-1" placeholder={`最多 ${Math.max(0, unallocated).toFixed(2)}`}/></div><Select value={rolloverTarget} onValueChange={(v) => setRolloverTarget(v as 'living'|'savings')}><SelectTrigger className="w-44"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="living">转入下月生活费</SelectItem><SelectItem value="savings">转入总存款</SelectItem></SelectContent></Select><Button variant="outline" disabled={!plan || Boolean(plan.rollover)} onClick={() => void applyRollover()}>处理结余</Button>
          <div className="ml-auto flex gap-2">{editable && <Button onClick={() => void savePlan()} disabled={saving || unallocated < -0.005}><Save className="h-4 w-4"/>{saving ? '保存中' : '保存计划'}</Button>}<Button variant={plan?.confirmed ? 'secondary' : 'outline'} disabled={!plan || plan.confirmed} onClick={() => void confirmPlan()}><Check className="h-4 w-4"/>{plan?.confirmed ? '本月已确认' : '确认本月用度'}</Button></div>
        </div>
        <p className="flex items-center gap-1 text-[11px] text-zinc-400"><BellRing className="h-3.5 w-3.5"/>每周首次打开时提醒检查规划；风险线按投资额度的 10% 自动计算，不影响交易记录功能。</p>
      </>}
    </CardContent>
  </Card>;
}

function localStorageSafeGet(key: string): string {
  if (typeof window === 'undefined') return '';
  try { return window.localStorage.getItem(key) ?? ''; } catch { return ''; }
}
function localStorageSafeSet(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* 本地提醒状态可降级 */ }
}
function getWeek(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return String(Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7));
}
