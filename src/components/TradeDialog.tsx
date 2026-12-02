'use client';

import { useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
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
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { CloseReason, VolumeTrend, BollContraction, BollWidth, Pattern } from '@/lib/schema';
import { POSITION_OPTIONS } from '@/lib/tradeLevel';
import { NO_DIRECTION } from '@/lib/quickOptions';
import type { QuickDialogTab } from '@/components/QuickOptionsDialog';
import type { DisciplineTag, Emotion } from '@/lib/review';
import { currencySymbol, fmt, getLevelColor } from '@/lib/format';
import { formatTradeDateTime, splitDateTimeLocal } from '@/lib/date';
import { cn } from '@/lib/utils';
import { ReviewDetail, ReviewEditor } from '@/components/TradeReview';
import { useCurrency } from '@/components/CurrencyContext';
import type { useTradeForm } from '@/hooks/useTradeForm';
import { Money, toneOf } from './primitives';

type Form = ReturnType<typeof useTradeForm>;
type DialogMode = 'create' | 'edit' | 'view';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: DialogMode;
  form: Form;
  busy?: boolean;
  onSubmit: () => Promise<void>;
  /** 详情态下的「编辑」入口，由调用方切换到编辑模式 */
  onRequestEdit?: () => void;
  /** 用户自定义的快捷标的 */
  symbols: string[];
  /** 用户自定义的交易方向 */
  directions: string[];
  /** 用户自定义的常用策略模板 */
  strategies: string[];
  onManageQuickOptions: (tab: QuickDialogTab) => void;
}

const VOLUME_OPTIONS: { value: VolumeTrend; label: string }[] = [
  { value: 'no_trend', label: '无量能背离' },
  { value: 'top_divergence', label: '顶背离' },
  { value: 'bottom_divergence', label: '底背离' },
];

const CONTRACTION_OPTIONS: { value: BollContraction; label: string }[] = [
  { value: '1h', label: '1 小时' },
  { value: '2h', label: '2 小时' },
  { value: '4h_plus', label: '4 小时及以上' },
];

const WIDTH_OPTIONS: { value: BollWidth; label: string }[] = [
  { value: 'converged', label: '粘合' },
  { value: 'not_converged', label: '未粘合' },
];

const PATTERN_OPTIONS: { value: Pattern; label: string }[] = [
  { value: 'none', label: '无形态' },
  { value: 'head_shoulders', label: '头肩顶/底' },
  { value: 'double_top_bottom', label: '双顶/双底' },
  { value: 'triple_top_bottom', label: '三顶/三底' },
  { value: 'triangle', label: '三角形' },
  { value: 'cup_handle', label: '杯柄形' },
  { value: 'channel', label: '通道' },
];

const CLOSE_REASON_OPTIONS: { value: CloseReason; label: string }[] = [
  { value: 'profit', label: '止盈' },
  { value: 'loss', label: '止损' },
  { value: 'other', label: '其他' },
];

const TITLES: Record<DialogMode, { title: string; desc: string }> = {
  create: { title: '新增交易', desc: '记录一笔交易，分级系统会生成入场策略' },
  edit: { title: '编辑交易', desc: '修改记录后余额会自动重新结算' },
  view: { title: '交易详情', desc: '完整字段一览，可直接切换为编辑' },
};

/** 详情只读态的数值展示，空值统一显示「未填写」 */
function ReadValue({ value }: { value: string }) {
  return (
    <div className="flex min-h-8 items-center text-sm">
      {value.trim() ? value : <span className="text-muted-foreground">未填写</span>}
    </div>
  );
}

export function TradeDialog({
  open,
  onOpenChange,
  mode,
  form,
  busy,
  onSubmit,
  onRequestEdit,
  symbols,
  directions,
  strategies,
  onManageQuickOptions,
}: Props) {
  const { values, set, setGrader, openAmount, rMultiple, level } = form;
  const currency = useCurrency();
  const moneySymbol = currencySymbol(currency);
  const readOnly = mode === 'view';
  const isCreate = mode === 'create';
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(!isCreate || readOnly);

  // 编辑历史记录时，若其方向不在当前快捷项里，临时补进下拉，避免显示成空白
  const directionOptions =
    values.direction && !directions.includes(values.direction)
      ? [values.direction, ...directions]
      : directions;

  const setReview = (patch: {
    executionScore?: number;
    emotion?: Emotion;
    disciplineTags?: DisciplineTag[];
  }) => {
    if (patch.executionScore !== undefined) set('executionScore', patch.executionScore);
    if (patch.emotion !== undefined) set('emotion', patch.emotion);
    if (patch.disciplineTags !== undefined) set('disciplineTags', patch.disciplineTags);
  };

  const openTimeText = (() => {
    const { date, time } = splitDateTimeLocal(values.openDateTime);
    return formatTradeDateTime(date, time);
  })();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[86vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{TITLES[mode].title}</DialogTitle>
          <DialogDescription>{TITLES[mode].desc}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="trade-symbol">交易品种</Label>
              {!readOnly && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => onManageQuickOptions('symbols')}
                >
                  管理快捷项
                </button>
              )}
            </div>
            {readOnly ? (
              <ReadValue value={values.symbol} />
            ) : (
              <>
                <Input
                  id="trade-symbol"
                  placeholder="例如 ETH2406C"
                  value={values.symbol}
                  onChange={(e) => set('symbol', e.target.value)}
                />
                {symbols.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {symbols.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => set('symbol', item)}
                        className={cn(
                          'rounded-full border px-2.5 py-1 text-xs transition-colors',
                          values.symbol === item
                            ? 'border-foreground/40 bg-foreground/5 text-foreground'
                            : 'border-border text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="trade-direction">交易方向</Label>
                {!readOnly && (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => onManageQuickOptions('directions')}
                  >
                    管理
                  </button>
                )}
              </div>
              {readOnly ? (
                <ReadValue value={values.direction} />
              ) : (
                <Select
                  value={values.direction || NO_DIRECTION}
                  onValueChange={(v) => set('direction', v === NO_DIRECTION ? '' : v)}
                >
                  <SelectTrigger id="trade-direction">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_DIRECTION}>未指定</SelectItem>
                    {directionOptions.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="trade-open-time">开仓时间</Label>
              {readOnly ? (
                <ReadValue value={openTimeText} />
              ) : (
                <Input
                  id="trade-open-time"
                  type="datetime-local"
                  value={values.openDateTime}
                  onChange={(e) => set('openDateTime', e.target.value)}
                  className="num"
                />
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="trade-strategy">入场策略</Label>
              {!readOnly && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => onManageQuickOptions('strategies')}
                >
                  管理模板
                </button>
              )}
            </div>
            {readOnly ? (
              <ReadValue value={values.strategy} />
            ) : (
              <>
                <Input
                  id="trade-strategy"
                  placeholder="例如 A-/底背离/4h+收缩/未粘合，或自定义策略"
                  value={values.strategy}
                  onChange={(e) => set('strategy', e.target.value)}
                />
                {strategies.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {strategies.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => set('strategy', item)}
                        className={cn(
                          'rounded-full border px-2.5 py-1 text-xs transition-colors',
                          values.strategy === item
                            ? 'border-foreground/40 bg-foreground/5 text-foreground'
                            : 'border-border text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {isCreate && (
              <Collapsible
                open={advancedOpen}
                onOpenChange={setAdvancedOpen}
                className="rounded-lg border border-border bg-muted/30"
              >
                <CollapsibleTrigger className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
                  使用策略分级生成器（自动填入）
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 text-muted-foreground transition-transform',
                      advancedOpen && 'rotate-180'
                    )}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-3 border-t border-border p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Select
                      value={values.volumeTrend}
                      onValueChange={(v) => setGrader({ volumeTrend: v as VolumeTrend })}
                    >
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {VOLUME_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select
                      value={values.bollContraction}
                      onValueChange={(v) => setGrader({ bollContraction: v as BollContraction })}
                    >
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CONTRACTION_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select
                      value={values.bollWidth}
                      onValueChange={(v) => setGrader({ bollWidth: v as BollWidth })}
                    >
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WIDTH_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select
                      value={values.pattern}
                      onValueChange={(v) => setGrader({ pattern: v as Pattern })}
                    >
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PATTERN_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-baseline gap-2 border-t border-border pt-2">
                    <span className={`text-xl font-medium ${getLevelColor(level.level)}`}>
                      {level.level}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {level.description} · {level.suggestion}
                    </span>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="trade-position">仓位</Label>
              {readOnly ? (
                <ReadValue value={`${values.position}%`} />
              ) : (
                <Select
                  value={String(values.position)}
                  onValueChange={(v) => set('position', Number(v))}
                >
                  <SelectTrigger id="trade-position" className="num">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {POSITION_OPTIONS.map((opt) => (
                      <SelectItem key={opt} value={String(opt)}>
                        {opt}%
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="trade-open-amount">开仓金额（{currency}）</Label>
              {readOnly ? (
                <Money value={openAmount} />
              ) : (
                <>
                  <Input
                    id="trade-open-amount"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    placeholder={fmt(form.suggestedOpenAmount, { currency })}
                    value={values.openAmount}
                    onChange={(e) => set('openAmount', e.target.value)}
                    className="num"
                  />
                  <p className="text-xs text-muted-foreground">留空时按当前余额与仓位估算</p>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="trade-planned-risk">计划止损 1R（{currency}）</Label>
              {readOnly ? (
                Number(values.plannedRisk) > 0 ? (
                  <Money value={values.plannedRisk} />
                ) : (
                  <ReadValue value="" />
                )
              ) : (
                <Input
                  id="trade-planned-risk"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder={`可选，如 ${moneySymbol}20`}
                  value={values.plannedRisk}
                  onChange={(e) => set('plannedRisk', e.target.value)}
                  className="num"
                />
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="trade-fee">手续费（{currency}）</Label>
              {readOnly ? (
                Number(values.fee) > 0 ? <Money value={values.fee} /> : <ReadValue value="" />
              ) : (
                <Input
                  id="trade-fee"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder={`可选，如 ${moneySymbol}1.50`}
                  value={values.fee}
                  onChange={(e) => set('fee', e.target.value)}
                  className="num"
                />
              )}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <Label htmlFor="trade-closed" className="text-sm">
              是否已平仓
            </Label>
            {readOnly ? (
              <span className="text-sm">{values.isClosed ? '已平仓' : '持有中'}</span>
            ) : (
              <Switch
                id="trade-closed"
                checked={values.isClosed}
                onCheckedChange={(v) => set('isClosed', v)}
              />
            )}
          </div>

          {values.isClosed && (
            <div className="space-y-4 border-t border-border pt-4">
              <div className="space-y-2">
                <Label htmlFor="trade-close-reason">平仓原因</Label>
                {readOnly ? (
                  <ReadValue
                    value={
                      CLOSE_REASON_OPTIONS.find((o) => o.value === values.closeReason)?.label ?? ''
                    }
                  />
                ) : (
                  <Select
                    value={values.closeReason}
                    onValueChange={(v) => set('closeReason', v as CloseReason)}
                  >
                    <SelectTrigger id="trade-close-reason">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CLOSE_REASON_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="trade-pl">盈亏金额（{currency}）</Label>
                  {rMultiple !== null && (
                    <span
                      className={cn(
                        'num rounded border px-1.5 py-0.5 text-xs font-medium',
                        rMultiple > 0
                          ? 'border-up/30 bg-up/10 text-up'
                          : rMultiple < 0
                            ? 'border-down/30 bg-down/10 text-down'
                            : 'border-border text-muted-foreground'
                      )}
                    >
                      {rMultiple >= 0 ? '+' : ''}
                      {rMultiple.toFixed(2)}R
                    </span>
                  )}
                </div>
                {readOnly ? (
                  <Money value={values.profitLoss} tone={toneOf(Number(values.profitLoss) || 0)} />
                ) : (
                  <Input
                    id="trade-pl"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    placeholder="盈利为正，亏损为负"
                    value={values.profitLoss}
                    onChange={(e) => set('profitLoss', e.target.value)}
                    className="num"
                  />
                )}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="trade-chart-url">图表 / 截图链接（可选）</Label>
            {readOnly ? (
              values.chartUrl.trim() ? (
                <a
                  href={values.chartUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-foreground underline underline-offset-4 hover:opacity-80"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  打开复盘图表
                </a>
              ) : (
                <ReadValue value="" />
              )
            ) : (
              <Input
                id="trade-chart-url"
                type="url"
                placeholder="https://www.tradingview.com/x/..."
                value={values.chartUrl}
                onChange={(e) => set('chartUrl', e.target.value)}
              />
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="trade-remark">交易笔记 / 备注</Label>
            {readOnly ? (
              <div className="whitespace-pre-wrap break-words text-sm">
                {values.remark.trim() ? (
                  values.remark
                ) : (
                  <span className="text-muted-foreground">未填写</span>
                )}
              </div>
            ) : (
              <Textarea
                id="trade-remark"
                placeholder="记录入场依据、止损逻辑、平仓原因或这次的教训"
                value={values.remark}
                onChange={(e) => set('remark', e.target.value)}
                rows={3}
              />
            )}
          </div>

          <Collapsible open={reviewOpen} onOpenChange={setReviewOpen} className="rounded-lg border border-border">
            <CollapsibleTrigger className="flex w-full items-center justify-between px-3 py-2.5 text-sm font-medium">
              复盘（可选）
              <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', reviewOpen && 'rotate-180')} />
            </CollapsibleTrigger>
            <CollapsibleContent className="border-t border-border p-3">
              {readOnly ? (
                <ReviewDetail
                  score={values.executionScore}
                  emotion={values.emotion}
                  tags={values.disciplineTags}
                />
              ) : (
                <ReviewEditor
                  score={values.executionScore}
                  emotion={values.emotion}
                  tags={values.disciplineTags}
                  onChange={setReview}
                />
              )}
            </CollapsibleContent>
          </Collapsible>
        </div>

        <DialogFooter>
          {readOnly ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                关闭
              </Button>
              {onRequestEdit && <Button onClick={onRequestEdit}>编辑</Button>}
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button disabled={busy} onClick={() => void onSubmit()}>
                {isCreate ? '添加' : '保存'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
