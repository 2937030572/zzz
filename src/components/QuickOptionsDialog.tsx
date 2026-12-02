'use client';

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  QUICK_OPTION_LIMIT,
  defaultQuickOptions,
  defaultRiskGuard,
  maxLenOf,
  titleOf,
  validateLabel,
  type QuickKind,
  type QuickOptionsData,
} from '@/lib/quickOptions';
import type { SaveQuickOptionsResult } from '@/hooks/useQuickOptions';
import { useCurrency } from './CurrencyContext';

export type QuickDialogTab = QuickKind | 'riskGuard';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: QuickOptionsData;
  syncError: string | null;
  initialTab?: QuickDialogTab;
  onSave: (next: QuickOptionsData) => Promise<SaveQuickOptionsResult>;
}

const TABS: { id: QuickDialogTab; label: string }[] = [
  { id: 'symbols', label: '标的' },
  { id: 'directions', label: '方向' },
  { id: 'strategies', label: '常用策略' },
  { id: 'riskGuard', label: '风控护栏' },
];

const PLACEHOLDERS: Record<QuickKind, string> = {
  symbols: '例如 ETH2406C',
  directions: '例如 做多',
  strategies: '例如 突破回踩 / 4h+收缩',
};

/**
 * 快捷配置与每日风控护栏编辑器。
 * 父组件只在 open 时挂载本组件，草稿每次打开重新初始化。
 */
export function QuickOptionsDialog({
  open,
  onOpenChange,
  data,
  syncError,
  initialTab = 'symbols',
  onSave,
}: Props) {
  const currency = useCurrency();
  const [tab, setTab] = useState<QuickDialogTab>(initialTab);
  const [draft, setDraft] = useState<QuickOptionsData>(() => ({
    symbols: [...data.symbols],
    directions: [...data.directions],
    strategies: [...data.strategies],
    riskGuard: { ...data.riskGuard },
  }));
  const [newItem, setNewItem] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const defaults = useMemo(() => defaultQuickOptions(), []);
  const isListTab = tab !== 'riskGuard';
  const kind: QuickKind = isListTab ? tab : 'symbols';
  const list = draft[kind];
  const maxLen = maxLenOf(kind);

  const updateList = (next: string[]) => setDraft((prev) => ({ ...prev, [kind]: next }));

  const handleAdd = () => {
    const problem = validateLabel(list, kind, newItem);
    if (problem) {
      setError(problem);
      return;
    }
    updateList([...list, newItem.trim()]);
    setNewItem('');
    setError(null);
  };

  const handleRename = (index: number, value: string) => {
    updateList(list.map((item, i) => (i === index ? value : item)));
  };

  const handleMove = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const next = [...list];
    [next[index], next[target]] = [next[target], next[index]];
    updateList(next);
  };

  const handleRemove = (index: number) => updateList(list.filter((_, i) => i !== index));

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await onSave(draft);
      if (result.warnings.length > 0) toast.warning(result.warnings.join('；'));
      if (result.ok) {
        toast.success('配置已保存');
      } else {
        toast.warning(`已保存到本机，云端同步失败：${result.error ?? '未知错误'}`);
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[86vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>交易快捷配置与风控</DialogTitle>
          <DialogDescription>
            自定义「记一笔」常用标的、方向、策略模板，以及每日风控提醒阈值。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="flex gap-1 rounded-lg border border-border bg-muted/40 p-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setError(null);
                }}
                className={cn(
                  'flex-1 rounded-md px-2 py-1.5 text-xs sm:text-sm transition-colors',
                  tab === t.id
                    ? 'bg-background font-medium text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t.label}
                {t.id !== 'riskGuard' && (
                  <span className="num ml-1 text-[11px] text-muted-foreground">
                    {draft[t.id].length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {isListTab ? (
            <>
              <div className="space-y-2">
                {list.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                    还没有{titleOf(kind)}，添加后会出现在「记一笔」里
                  </p>
                ) : (
                  list.map((item, index) => (
                    <div key={index} className="flex items-center gap-1">
                      <Input
                        value={item}
                        maxLength={maxLen}
                        aria-label={`${titleOf(kind)} ${index + 1}`}
                        onChange={(e) => handleRename(index, e.target.value)}
                        className="h-8 flex-1"
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground"
                        disabled={index === 0}
                        aria-label="上移"
                        onClick={() => handleMove(index, -1)}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground"
                        disabled={index === list.length - 1}
                        aria-label="下移"
                        onClick={() => handleMove(index, 1)}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-down"
                        aria-label="删除"
                        onClick={() => handleRemove(index)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-1.5 border-t border-border pt-3">
                <div className="flex gap-2">
                  <Input
                    value={newItem}
                    maxLength={maxLen}
                    placeholder={PLACEHOLDERS[kind]}
                    onChange={(e) => {
                      setNewItem(e.target.value);
                      setError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAdd();
                      }
                    }}
                    className="h-8"
                  />
                  <Button
                    variant="secondary"
                    className="h-8 shrink-0"
                    disabled={!newItem.trim()}
                    onClick={handleAdd}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    添加
                  </Button>
                </div>
                {error ? (
                  <p className="text-xs text-down">{error}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    最多 {QUICK_OPTION_LIMIT} 项，每项不超过 {maxLen} 个字符
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-border pt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => updateList([...defaults[kind]])}
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  恢复默认
                </Button>
                {syncError && <span className="text-xs text-muted-foreground">云端未同步</span>}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-muted-foreground" />
                  <div>
                    <Label htmlFor="rg-enabled" className="text-sm">
                      启用每日风控提醒
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      触及阈值时在首页顶部给出温和提示，帮你管住手
                    </p>
                  </div>
                </div>
                <Switch
                  id="rg-enabled"
                  checked={draft.riskGuard.enabled}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({
                      ...prev,
                      riskGuard: { ...prev.riskGuard, enabled: checked },
                    }))
                  }
                />
              </div>

              <div className="space-y-3 rounded-lg border border-border p-3">
                <div className="space-y-1.5">
                  <Label htmlFor="rg-loss" className="text-xs">
                    单日最大亏损限额（{currency}，0 表示不限制）
                  </Label>
                  <Input
                    id="rg-loss"
                    type="number"
                    min="0"
                    step="1"
                    className="num h-8"
                    value={draft.riskGuard.dailyMaxLossByCurrency?.[currency] ?? (currency === 'USD' ? draft.riskGuard.dailyMaxLoss || '' : '')}
                    placeholder="例如 50"
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        riskGuard: {
                          ...prev.riskGuard,
                          dailyMaxLossByCurrency: {
                            USD: prev.riskGuard.dailyMaxLossByCurrency?.USD ?? prev.riskGuard.dailyMaxLoss,
                            CNY: prev.riskGuard.dailyMaxLossByCurrency?.CNY ?? 0,
                            [currency]: Math.max(0, Number(e.target.value) || 0),
                          },
                          dailyMaxLoss: currency === 'USD'
                            ? Math.max(0, Number(e.target.value) || 0)
                            : prev.riskGuard.dailyMaxLoss,
                        },
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rg-trades" className="text-xs">
                    单日最多交易笔数（0 表示不限制）
                  </Label>
                  <Input
                    id="rg-trades"
                    type="number"
                    min="0"
                    step="1"
                    className="num h-8"
                    value={draft.riskGuard.dailyMaxTrades || ''}
                    placeholder="例如 5"
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        riskGuard: {
                          ...prev.riskGuard,
                          dailyMaxTrades: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        },
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rg-streak" className="text-xs">
                    连续亏损熔断提醒笔数（0 表示不限制）
                  </Label>
                  <Input
                    id="rg-streak"
                    type="number"
                    min="0"
                    step="1"
                    className="num h-8"
                    value={draft.riskGuard.maxLossStreak || ''}
                    placeholder="例如 3"
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        riskGuard: {
                          ...prev.riskGuard,
                          maxLossStreak: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        },
                      }))
                    }
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, riskGuard: defaultRiskGuard() }))
                  }
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  恢复默认
                </Button>
                {syncError && <span className="text-xs text-muted-foreground">云端未同步</span>}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={saving} onClick={() => void handleSave()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
