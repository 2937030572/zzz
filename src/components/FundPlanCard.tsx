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

type Allocation = { id: string; name: string; amount: number };
type Plan = {
  total_assets: string | number; investment_percent: string | number; investment_amount: string | number;
  allocations: Allocation[]; edit_count: number; confirmed: boolean; rollover: unknown;
};
const keyFor = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const money = (v: unknown) => Number(v) || 0;
const round2 = (v: number) => Math.round(v * 100) / 100;
const DEFAULT_ALLOCATIONS: Allocation[] = [
  { id: 'living', name: '生活费', amount: 0 },
  { id: 'savings', name: '总存款', amount: 0 },
];

export function FundPlanCard() {
  const [month, setMonth] = useState(() => keyFor(new Date()));
  const [totalAssets, setTotalAssets] = useState('');
  const [percent, setPercent] = useState('');
  const [allocations, setAllocations] = useState<Allocation[]>(DEFAULT_ALLOCATIONS);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lossLimit, setLossLimit] = useState('');
  const [rolloverAmount, setRolloverAmount] = useState('');
  const [rolloverTarget, setRolloverTarget] = useState<'living' | 'savings'>('living');
  const [newName, setNewName] = useState('');
  const invest = useMemo(() => round2((money(totalAssets) * money(percent)) / 100), [totalAssets, percent]);
  const allocated = useMemo(() => round2(allocations.reduce((sum, a) => sum + money(a.amount), 0)), [allocations]);
  const unallocated = round2(money(totalAssets) - invest - allocated);
  const monthLoss = useMemo(() => {
    const raw = localStorageSafeGet(`tn.fundPlan.loss.${month}`);
    return money(raw);
  }, [month]);
  const reachedLimit = money(lossLimit) > 0 && monthLoss >= money(lossLimit);

  const load = useCallback(async (target: string) => {
    setLoading(true);
    try {
      const { plan: remote } = await api.fundPlans.get(target) as { plan: Plan | null };
      setPlan(remote);
      if (remote) {
        setTotalAssets(String(remote.total_assets));
        setPercent(String(remote.investment_percent));
        setAllocations(remote.allocations ?? []);
      } else {
        setTotalAssets(''); setPercent(''); setAllocations(DEFAULT_ALLOCATIONS);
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
    const now = new Date();
    const weekKey = `${now.getFullYear()}-W${getWeek(now)}`;
    const storageKey = `tn.fundPlan.weekly.${month}`;
    if (now.getDate() <= 7 || now.getDay() === 1) {
      const last = window.localStorage.getItem(storageKey);
      if (last !== weekKey) {
        window.localStorage.setItem(storageKey, weekKey);
        toast.info('每周资金计划提醒：检查本周支出与资金分配是否符合规划。');
      }
    }
  }, [month]);

  const savePlan = async () => {
    const total = money(totalAssets); const pct = money(percent);
    if (!totalAssets || !percent || pct < 0 || pct > 100) { toast.error('请填写有效的总资产与投资比例（0–100%）'); return; }
    if (invest + allocated > total + 0.005) { toast.error('投资额度与其他分配合计不能超过总资产'); return; }
    setSaving(true);
    try {
      const result = await api.fundPlans.save({ month, totalAssets: total, investmentPercent: pct, allocations });
      setPlan(result.plan as Plan); toast.success('本月资金规划已保存');
    } catch (error) { toast.error(error instanceof Error ? error.message : '保存计划失败'); }
    finally { setSaving(false); }
  };

  const confirmPlan = async () => {
    try { const result = await api.fundPlans.confirm(month); setPlan(result.plan as Plan); toast.success('已确认本月资金用度'); }
    catch (error) { toast.error(error instanceof Error ? error.message : '确认失败'); }
  };

  const addAllocation = () => {
    const name = newName.trim();
    if (!name) return;
    if (allocations.length >= 20 || allocations.some((a) => a.name.toLowerCase() === name.toLowerCase())) { toast.error('分配项目不能重复，最多 20 项'); return; }
    setAllocations((prev) => [...prev, { id: crypto.randomUUID(), name, amount: 0 }]); setNewName('');
  };

  const applyRollover = async () => {
    const amount = money(rolloverAmount);
    if (!plan || amount <= 0 || amount > unallocated + 0.005) { toast.error('结余金额必须大于零且不能超过未分配结余'); return; }
    try {
      await api.fundPlans.rollover({ month, addTo: rolloverTarget, amount, livingName: '生活费' });
      await load(month); toast.success('结余已记入下月规划');
    } catch (error) { toast.error(error instanceof Error ? error.message : '结余处理失败'); }
  };

  const editable = !plan || (!plan.confirmed && plan.edit_count < 2);
  return <Card className="overflow-hidden border-amber-300/70 bg-gradient-to-br from-amber-50/90 via-card to-emerald-50/60 shadow-md dark:border-amber-900/60 dark:from-amber-950/25 dark:to-emerald-950/20">
    <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div><div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-amber-600"/><h2 className="text-lg font-semibold">独立资金规划与风控</h2></div><p className="mt-1 text-xs text-muted-foreground">仅用于个人预算，不关联交易记录或交易盈亏</p></div>
      <div className="flex items-center gap-2"><Label htmlFor="plan-month" className="sr-only">计划月份</Label><Input id="plan-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="num w-40 bg-background"/><span className="text-xs text-muted-foreground">编辑 {plan?.edit_count ?? 0}/2 次</span></div>
    </CardHeader>
    <CardContent className="space-y-4">
      {loading ? <div className="h-24 animate-pulse rounded-lg bg-muted/50"/> : <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-amber-300/70 bg-background/80 p-3"><Label htmlFor="plan-assets">总资产（所有资金总额）</Label><Input id="plan-assets" type="number" min="0" step="0.01" value={totalAssets} disabled={!editable} onChange={(e) => setTotalAssets(e.target.value)} className="num mt-1 text-lg font-semibold" placeholder="填写总资产"/></div>
          <div className="rounded-xl border border-emerald-400/60 bg-emerald-500/10 p-3"><Label htmlFor="plan-percent">可投资比例</Label><div className="mt-1 flex items-center gap-2"><Input id="plan-percent" type="number" min="0" max="100" step="0.1" value={percent} disabled={!editable} onChange={(e) => setPercent(e.target.value)} className="num text-lg font-bold text-emerald-700 dark:text-emerald-300" placeholder="例如 20"/><span className="text-lg font-bold text-emerald-600">%</span></div><div className="num mt-1 text-xl font-black text-emerald-600 dark:text-emerald-300"><Money value={invest} decimals={2}/></div></div>
          <div className="rounded-xl border border-border bg-background/75 p-3"><div className="text-xs text-muted-foreground">其他分配</div><div className="num mt-2 text-lg font-bold"><Money value={allocated}/></div><div className="mt-1 text-xs text-muted-foreground">生活费、存款及自定义项目</div></div>
          <div className="rounded-xl border border-border bg-background/75 p-3"><div className="text-xs text-muted-foreground">尚未分配</div><div className={`num mt-2 text-lg font-bold ${unallocated < -0.005 ? 'text-down' : 'text-foreground'}`}><Money value={unallocated}/></div><div className="mt-1 text-xs text-muted-foreground">总资产 − 投资额 − 其他分配</div></div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {allocations.map((item) => <div key={item.id} className="flex items-end gap-2 rounded-lg border border-border/80 bg-background/60 p-2.5"><div className="min-w-0 flex-1"><Label htmlFor={`allocation-${item.id}`} className="text-xs">{item.name}</Label><Input id={`allocation-${item.id}`} type="number" min="0" step="0.01" value={item.amount} disabled={!editable} onChange={(e) => setAllocations((prev) => prev.map((a) => a.id === item.id ? { ...a, amount: money(e.target.value) } : a))} className="num mt-1"/></div>{!['living','savings'].includes(item.id) && <Button variant="ghost" size="icon" disabled={!editable} aria-label={`删除${item.name}`} onClick={() => setAllocations((prev) => prev.filter((a) => a.id !== item.id))}><Trash2 className="h-4 w-4"/></Button>}</div>)}
          {editable && allocations.length < 20 && <div className="flex items-end gap-2 rounded-lg border border-dashed border-border p-2.5"><div className="flex-1"><Label htmlFor="allocation-new" className="text-xs">新增分配项目</Label><Input id="allocation-new" value={newName} maxLength={32} onChange={(e) => setNewName(e.target.value)} placeholder="例如：保险" className="mt-1" onKeyDown={(e) => e.key === 'Enter' && addAllocation()}/></div><Button type="button" variant="outline" onClick={addAllocation}><Plus className="h-4 w-4"/>添加</Button></div>}
        </div>
        {lossLimit && <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${reachedLimit ? 'border-down/50 bg-down/10 text-down' : 'border-border bg-background/60'}`}><CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/><div>本月独立预算亏损记录：<strong className="num">{monthLoss.toFixed(2)}</strong> / {money(lossLimit).toFixed(2)}{reachedLimit && <strong> · 已达到预算上限，请暂停使用本月投资预算</strong>}</div></div>}
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border/80 bg-background/55 p-3"><div className="min-w-40 flex-1"><Label htmlFor="plan-loss-limit" className="text-xs">本月预算亏损提醒上限（可选）</Label><Input id="plan-loss-limit" type="number" min="0" step="0.01" value={lossLimit} onChange={(e) => setLossLimit(e.target.value)} className="num mt-1" placeholder="留空表示不统计预算亏损"/></div><div className="min-w-32 flex-1"><Label className="text-xs">记入本月预算亏损</Label><Input type="number" min="0" step="0.01" value={localStorageSafeGet(`tn.fundPlan.loss.${month}`)} onChange={(e) => localStorageSafeSet(`tn.fundPlan.loss.${month}`, e.target.value)} className="num mt-1" placeholder="手动记录预算损失"/></div></div>
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3"><div className="min-w-32 flex-1"><Label htmlFor="rollover-amount" className="text-xs">月底结余金额</Label><Input id="rollover-amount" type="number" min="0" step="0.01" value={rolloverAmount} onChange={(e) => setRolloverAmount(e.target.value)} className="num mt-1" placeholder={`最多 ${Math.max(0, unallocated).toFixed(2)}`}/></div><Select value={rolloverTarget} onValueChange={(v) => setRolloverTarget(v as 'living'|'savings')}><SelectTrigger className="w-44"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="living">转入下月生活费</SelectItem><SelectItem value="savings">转入总存款</SelectItem></SelectContent></Select><Button variant="outline" disabled={!plan || Boolean(plan.rollover)} onClick={() => void applyRollover()}>处理结余</Button>
          <div className="ml-auto flex gap-2">{editable && <Button onClick={() => void savePlan()} disabled={saving || unallocated < -0.005}><Save className="h-4 w-4"/>{saving ? '保存中' : '保存计划'}</Button>}<Button variant={plan?.confirmed ? 'secondary' : 'outline'} disabled={!plan || plan.confirmed} onClick={() => void confirmPlan()}><Check className="h-4 w-4"/>{plan?.confirmed ? '本月已确认' : '确认本月用度'}</Button></div>
        </div>
        <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><BellRing className="h-3.5 w-3.5"/>每周首次打开时提醒检查规划；本地预算亏损达到上限会显示提示，但不影响交易记录功能。</p>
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
