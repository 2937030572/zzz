'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, CircleAlert, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { fmtSigned } from '@/lib/format';

type Allocation = { id: string; name: string; percent: number; amount?: number };
type Plan = {
  total_assets: string | number;
  investment_percent: string | number;
  investment_amount: string | number;
  usd_cny_rate?: string | number | null;
  allocations: Allocation[];
  weekly_checkin: Record<string, boolean>;
};

type MonthlyPnl = { usd: number; cny: number; hasUsdAccounts: boolean };

const num = (value: unknown) => {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
};
const cents = (value: number) => Math.round(value * 100) / 100;

function weekKey(date: Date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${Math.ceil((((d.getTime() - first.getTime()) / 86400000) + 1) / 7)}`;
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function FundPlanCard({ tradeRevision }: { tradeRevision: number }) {
  const [totalAssets, setTotalAssets] = useState('');
  const [investmentPercent, setInvestmentPercent] = useState('');
  const [usdCnyRate, setUsdCnyRate] = useState('');
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [newName, setNewName] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [monthlyPnl, setMonthlyPnl] = useState<MonthlyPnl>({ usd: 0, cny: 0, hasUsdAccounts: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const loadSequence = useRef(0);
  const riskSequence = useRef(0);
  const previousTradeRevision = useRef(tradeRevision);
  const currentMonth = monthKey(new Date());

  const assets = num(totalAssets);
  const investPercent = num(investmentPercent);
  const investmentAmount = cents(assets * investPercent / 100);
  const allocationPercent = allocations.reduce((sum, item) => sum + num(item.percent), 0);
  const unusedPercent = cents(100 - investPercent - allocationPercent);
  const unusedAmount = cents(assets * unusedPercent / 100);
  const rate = num(usdCnyRate);
  const rateValid = usdCnyRate.trim() !== '' && Number.isFinite(rate) && rate > 0 && rate <= 1000;
  const monthlyNetPnlCny = cents(monthlyPnl.cny + (rateValid ? monthlyPnl.usd * rate : 0));
  const lossCny = monthlyPnl.hasUsdAccounts && !rateValid
    ? null
    : Math.max(0, cents(-monthlyNetPnlCny));
  const hasRiskPlan = Boolean(totalAssets.trim() && investmentPercent.trim());
  const limitReached = hasRiskPlan && investmentAmount > 0 && lossCny !== null && lossCny >= investmentAmount;
  const now = new Date();
  const currentWeek = weekKey(now);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    ++riskSequence.current;
    setLoading(true);
    try {
      const result = await api.fundPlans.get(currentMonth);
      if (sequence !== loadSequence.current) return;

      setPlan(result.plan as unknown as Plan | null);
      setMonthlyPnl(result.monthlyRealizedPnl);
      if (result.plan) {
        setTotalAssets(String(result.plan.total_assets));
        setInvestmentPercent(String(result.plan.investment_percent));
        setUsdCnyRate(String(result.plan.usd_cny_rate ?? ''));
        setAllocations(result.plan.allocations.map((item) => ({
          id: item.id,
          name: item.name,
          percent: item.percent,
          amount: item.amount,
        })));
      } else {
        setTotalAssets('');
        setInvestmentPercent('');
        setUsdCnyRate('');
        setAllocations([]);
      }
    } catch (error) {
      if (sequence === loadSequence.current) {
        setPlan(null);
        toast.error(error instanceof Error ? error.message : '资金规划或汇率加载失败');
      }
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [currentMonth]);

  const refreshRisk = useCallback(async () => {
    const sequence = ++riskSequence.current;
    try {
      const result = await api.fundPlans.get(currentMonth);
      if (sequence !== riskSequence.current) return;
      setMonthlyPnl(result.monthlyRealizedPnl);
    } catch (error) {
      if (sequence === riskSequence.current) {
        toast.error(error instanceof Error ? error.message : '本月风控金额刷新失败');
      }
    }
  }, [currentMonth]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (previousTradeRevision.current === tradeRevision) return;
    previousTradeRevision.current = tradeRevision;
    void refreshRisk();
  }, [refreshRisk, tradeRevision]);

  useEffect(() => {
    if (plan && plan.weekly_checkin?.[currentWeek] === undefined) {
      toast.info('本周资金规划待确认');
    }
  }, [plan, currentWeek]);

  const savePlan = async () => {
    if (!totalAssets.trim() || !investmentPercent.trim() || assets < 0 || investPercent < 0 || investPercent > 100) {
      toast.error('请填写有效的人民币总资产和投资比例');
      return;
    }
    if (usdCnyRate.trim() && !rateValid) {
      toast.error('USD/CNY 汇率必须是大于 0 且不超过 1000 的数字');
      return;
    }
    if (monthlyPnl.hasUsdAccounts && !rateValid) {
      toast.error('请填写手动 USD/CNY 汇率后保存，以便准确汇总所有账户的风控金额');
      return;
    }
    if (investPercent + allocationPercent > 100.000001) {
      toast.error('投资与自定义分配比例合计不能超过 100%');
      return;
    }

    setSaving(true);
    try {
      const result = await api.fundPlans.save({
        totalAssets: assets,
        investmentPercent: investPercent,
        usdCnyRate: rateValid ? rate : null,
        allocations: allocations.map(({ id, name, percent }) => ({ id, name, percent })),
      });
      setPlan(result.plan as unknown as Plan);
      toast.success('持续资金规划已保存');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存规划失败');
    } finally {
      setSaving(false);
    }
  };

  const checkIn = async (checked: boolean) => {
    try {
      const result = await api.fundPlans.setWeeklyCheckin(currentWeek, checked);
      setPlan(result.plan as unknown as Plan);
      toast.success('本周执行情况已保存');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '周检查保存失败');
    }
  };

  const addAllocation = () => {
    const name = newName.trim();
    if (!name) return;
    if (allocations.length >= 20 || allocations.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      toast.error('名称不能重复，最多添加 20 项');
      return;
    }
    setAllocations((items) => [...items, { id: crypto.randomUUID(), name, percent: 0 }]);
    setNewName('');
  };

  return (
    <Card className="overflow-hidden border-border bg-card text-card-foreground shadow-xl">
      <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-money" />
            <h2 className="text-lg font-semibold">持续资金规划</h2>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            规划跨月持续使用；总资产比例作为本月所有交易账户的人民币净亏损上限。
          </p>
        </div>
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {currentMonth} · 全部交易账户
        </span>
      </CardHeader>

      <CardContent className="space-y-4">
        {loading ? (
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <div className="rounded-xl border border-border bg-background/70 p-3">
                <Label htmlFor="plan-assets" className="text-foreground/85">总资产（人民币）</Label>
                <Input
                  id="plan-assets"
                  type="number"
                  min="0"
                  step="0.01"
                  value={totalAssets}
                  onChange={(event) => setTotalAssets(event.target.value)}
                  className="num mt-1 border-input bg-card text-lg font-semibold text-money"
                  placeholder="填写总资产"
                />
              </div>

              <div className="rounded-xl border border-up/50 bg-up/10 p-3">
                <Label htmlFor="plan-invest-percent" className="text-up">本月净亏损上限占比</Label>
                <div className="mt-1 flex items-center gap-2">
                  <Input
                    id="plan-invest-percent"
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={investmentPercent}
                    onChange={(event) => setInvestmentPercent(event.target.value)}
                    className="num border-up/40 bg-background text-lg font-bold text-up"
                    placeholder="比例"
                  />
                  <span className="font-bold text-up">%</span>
                </div>
                <div className="num money-value mt-1 text-3xl font-black tracking-tight text-up sm:text-4xl">
                  ¥{investmentAmount.toFixed(2)}
                </div>
                <div className="mt-1 text-[10px] text-up/70">总资产的 {investPercent.toFixed(1)}%</div>
              </div>

              <div className="rounded-xl border border-amber-400/40 bg-amber-400/5 p-3">
                <Label htmlFor="usd-cny-rate" className="text-amber-300">手动汇率（1 USD = CNY）</Label>
                <Input
                  id="usd-cny-rate"
                  type="number"
                  min="0.000001"
                  max="1000"
                  step="0.0001"
                  value={usdCnyRate}
                  onChange={(event) => setUsdCnyRate(event.target.value)}
                  className="num mt-1 border-amber-400/40 bg-background text-lg font-bold text-amber-300"
                  placeholder="填写美元兑人民币汇率"
                />
                <div className="mt-1 text-[10px] text-muted-foreground">保存资金规划时一并保存</div>
              </div>

              <div className="rounded-xl border border-border bg-background/70 p-3">
                <div className="text-xs text-muted-foreground">
                  自定义分配合计 <span className="text-[10px] text-muted-foreground/70">{cents(allocationPercent)}%</span>
                </div>
                <div className="num money-value mt-2 text-2xl font-extrabold text-money sm:text-3xl">
                  ¥{cents(assets * allocationPercent / 100).toFixed(2)}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-background/70 p-3">
                <div className="text-xs text-muted-foreground">
                  未分配资产 <span className="text-[10px] text-muted-foreground/70">{unusedPercent.toFixed(2)}%</span>
                </div>
                <div className={`num money-value mt-2 text-2xl font-extrabold sm:text-3xl ${unusedPercent < -0.00001 ? 'text-down' : 'text-sky-300'}`}>
                  ¥{unusedAmount.toFixed(2)}
                </div>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {allocations.map((item) => {
                const amount = cents(assets * item.percent / 100);
                return (
                  <div key={item.id} className="flex items-end gap-2 rounded-lg border border-border bg-background/70 p-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <Label htmlFor={`allocation-${item.id}`} className="truncate text-xs text-foreground/85">{item.name}</Label>
                        <span className="num money-value text-xl font-extrabold text-money sm:text-2xl">¥{amount.toFixed(2)}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <Input
                          id={`allocation-${item.id}`}
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          value={item.percent}
                          onChange={(event) => setAllocations((items) => items.map((current) => (
                            current.id === item.id ? { ...current, percent: num(event.target.value) } : current
                          )))}
                          className="num h-7 max-w-24 border-input bg-card text-xs text-muted-foreground"
                        />
                        <span className="text-[10px] text-muted-foreground">占总资产比例 %</span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除${item.name}`}
                      onClick={() => setAllocations((items) => items.filter((current) => current.id !== item.id))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                );
              })}

              {allocations.length < 20 && (
                <div className="flex items-end gap-2 rounded-lg border border-dashed border-border bg-background/70 p-2.5">
                  <div className="min-w-0 flex-1">
                    <Label htmlFor="allocation-new" className="text-xs text-foreground/85">自定义项目名称</Label>
                    <Input
                      id="allocation-new"
                      value={newName}
                      maxLength={32}
                      onChange={(event) => setNewName(event.target.value)}
                      placeholder="例如：房租、储蓄"
                      className="mt-1 border-input bg-card text-foreground"
                      onKeyDown={(event) => event.key === 'Enter' && addAllocation()}
                    />
                  </div>
                  <Button type="button" variant="outline" onClick={addAllocation}>
                    <Plus className="h-4 w-4" />添加
                  </Button>
                </div>
              )}
            </div>

            <div className={`flex items-start gap-2 rounded-lg border px-3 py-3 text-sm ${limitReached ? 'border-down/60 bg-down/10 text-down' : 'border-border bg-background/70 text-foreground'}`}>
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">
                  {limitReached ? '本月所有账户净亏损已达上限：建议停止新增投资' : '本月所有账户已实现净亏损'}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  <span>USD账户净盈亏 </span>
                  <span className="money-value text-sm text-money">{fmtSigned(monthlyPnl.usd, { currency: 'USD' })}</span>
                  {' × '}{rateValid ? rate.toFixed(4) : '未填写'}{' + CNY账户净盈亏 '}
                  <span className="money-value text-sm text-money">{fmtSigned(monthlyPnl.cny, { currency: 'CNY' })}</span>
                  {' = 月净盈亏 '}
                  <span className="money-value text-sm text-money">{monthlyPnl.hasUsdAccounts && !rateValid ? '待填写汇率' : fmtSigned(monthlyNetPnlCny, { currency: 'CNY' })}</span>
                  {' · 净亏损 '}
                  <span className="money-value text-sm text-down">{lossCny === null ? '—' : `¥${lossCny.toFixed(2)}`}</span>
                  {' / '}
                  <span className="money-value text-sm text-up">¥{investmentAmount.toFixed(2)}</span>
                  {' 本月上限'}
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  统计 {currentMonth} 全部账户已平仓交易；盈利抵扣亏损，未平仓交易不计。USD 按你填写的汇率换算成人民币，交易记录变更后自动刷新。
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/70 p-3 text-sm">
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-money" />
                <span>本周是否按资金计划执行？</span>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={plan?.weekly_checkin?.[currentWeek] === true ? 'secondary' : 'outline'}
                  disabled={!plan}
                  onClick={() => void checkIn(true)}
                >
                  按计划
                </Button>
                <Button
                  size="sm"
                  variant={plan?.weekly_checkin?.[currentWeek] === false ? 'secondary' : 'outline'}
                  disabled={!plan}
                  onClick={() => void checkIn(false)}
                >
                  未完全按计划
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">
                投资风控额度 + 自定义分配比例不能超过总资产的 100%。
              </span>
              <Button onClick={() => void savePlan()} disabled={saving || unusedPercent < -0.00001}>
                <Save className="h-4 w-4" />{saving ? '保存中' : '保存规划'}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
