'use client';

import { useCallback, useMemo, useState } from 'react';
import type {
  CloseReason,
  PositionType,
  VolumeTrend,
  BollContraction,
  BollWidth,
  Pattern,
  CreateTradeInput,
} from '@/lib/schema';
import type { DisciplineTag, Emotion } from '@/lib/review';
import { clampExecutionScore, parseDisciplineTags, parseEmotion } from '@/lib/review';
import { calcTradeLevel, buildStrategyText } from '@/lib/tradeLevel';
import { nowDateTimeLocal, splitDateTimeLocal, combineDateTime } from '@/lib/date';

export interface TradeFormValues {
  symbol: string;
  /** 交易方向，来自用户自定义的快捷项；空串表示未指定 */
  direction: string;
  strategy: string;
  position: PositionType;
  /** 手填优先；留空时按余额和仓位自动估算 */
  openAmount: string;
  openDateTime: string;
  closeReason: CloseReason;
  remark: string;
  profitLoss: string;
  isClosed: boolean;
  volumeTrend: VolumeTrend;
  bollContraction: BollContraction;
  bollWidth: BollWidth;
  pattern: Pattern;
  // ── 复盘字段 ──
  executionScore: number;
  disciplineTags: DisciplineTag[];
  emotion: Emotion;
  // ── 风控与图表 ──
  plannedRisk: string;
  fee: string;
  chartUrl: string;
}

function initialValues(): TradeFormValues {
  return {
    symbol: '',
    direction: '',
    strategy: '',
    position: 5,
    openAmount: '',
    openDateTime: nowDateTimeLocal(),
    closeReason: 'profit',
    remark: '',
    profitLoss: '',
    isClosed: true,
    volumeTrend: 'no_trend',
    bollContraction: '1h',
    bollWidth: 'not_converged',
    pattern: 'none',
    executionScore: 0,
    disciplineTags: [],
    emotion: '',
    plannedRisk: '',
    fee: '',
    chartUrl: '',
  };
}

export function useTradeForm(balance: number) {
  const [values, setValues] = useState<TradeFormValues>(initialValues);

  const set = useCallback(
    <K extends keyof TradeFormValues>(key: K, value: TradeFormValues[K]) => {
      setValues((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  /** reset 可接受覆盖值，用于把用户配置的默认方向预填进表单 */
  const reset = useCallback(
    (overrides?: Partial<TradeFormValues>) => setValues({ ...initialValues(), ...overrides }),
    []
  );

  /** 用已有交易填充表单（编辑/查看/快捷平仓场景） */
  const load = useCallback(
    (
      trade: {
        symbol: string;
        direction?: string;
        strategy: string;
        position: number;
        openAmount?: number;
        date: string;
        openTime: string;
        closeReason: CloseReason;
        remark?: string;
        profitLoss: number;
        isClosed: boolean;
        executionScore?: number;
        disciplineTags?: string[];
        emotion?: string;
        plannedRisk?: number;
        fee?: number;
        chartUrl?: string;
      },
      opts?: { quickClose?: boolean }
    ) => {
      const quickClose = Boolean(opts?.quickClose);
      setValues((prev) => ({
        ...prev,
        symbol: trade.symbol,
        direction: trade.direction ?? '',
        strategy: trade.strategy,
        position: trade.position as PositionType,
        openAmount: trade.openAmount != null ? String(trade.openAmount) : '',
        openDateTime: combineDateTime(trade.date, trade.openTime),
        closeReason: quickClose && trade.closeReason === 'pending' ? 'profit' : trade.closeReason,
        remark: trade.remark ?? '',
        profitLoss: quickClose ? '' : String(trade.profitLoss ?? 0),
        isClosed: quickClose ? true : trade.isClosed,
        executionScore: clampExecutionScore(trade.executionScore),
        disciplineTags: parseDisciplineTags(trade.disciplineTags),
        emotion: parseEmotion(trade.emotion),
        plannedRisk: trade.plannedRisk && trade.plannedRisk > 0 ? String(trade.plannedRisk) : '',
        fee: trade.fee && trade.fee > 0 ? String(trade.fee) : '',
        chartUrl: trade.chartUrl ?? '',
      }));
    },
    []
  );

  const suggestedOpenAmount = useMemo(
    () => (Number(balance) * values.position) / 100,
    [balance, values.position]
  );

  const enteredOpenAmount = Number(values.openAmount);
  const openAmount =
    values.openAmount.trim() !== '' &&
    Number.isFinite(enteredOpenAmount) &&
    enteredOpenAmount >= 0
      ? enteredOpenAmount
      : suggestedOpenAmount;

  const rMultiple = useMemo(() => {
    if (!values.isClosed || !values.profitLoss.trim()) return null;
    const risk = Number(values.plannedRisk);
    const pl = Number(values.profitLoss);
    if (!Number.isFinite(risk) || risk <= 0 || !Number.isFinite(pl)) return null;
    return pl / risk;
  }, [values.isClosed, values.plannedRisk, values.profitLoss]);

  const level = useMemo(
    () =>
      calcTradeLevel(values.volumeTrend, values.bollContraction, values.bollWidth, values.pattern),
    [values.volumeTrend, values.bollContraction, values.bollWidth, values.pattern]
  );

  /** 根据分级器四项状态生成策略文本，并同步回 strategy 输入框 */
  const setGrader = useCallback(
    (
      patch: Partial<
        Pick<TradeFormValues, 'volumeTrend' | 'bollContraction' | 'bollWidth' | 'pattern'>
      >
    ) => {
      setValues((prev) => {
        const next = { ...prev, ...patch };
        return {
          ...next,
          strategy: buildStrategyText(
            next.volumeTrend,
            next.bollContraction,
            next.bollWidth,
            next.pattern
          ),
        };
      });
    },
    []
  );

  const buildPayload = useCallback(
    (_mode: 'create' | 'edit', accountId: number): CreateTradeInput => {
      const { date, time } = splitDateTimeLocal(values.openDateTime);
      const pl = Number(values.profitLoss);
      const risk = Number(values.plannedRisk);
      const fee = Number(values.fee);

      return {
        symbol: values.symbol.trim(),
        direction: values.direction.trim(),
        strategy: values.strategy.trim(),
        position: values.position,
        openAmount,
        openTime: time,
        closeReason: values.isClosed ? values.closeReason : 'pending',
        remark: values.remark.trim(),
        profitLoss: values.isClosed && Number.isFinite(pl) ? pl : 0,
        date,
        isClosed: values.isClosed,
        accountId,
        executionScore: clampExecutionScore(values.executionScore),
        disciplineTags: parseDisciplineTags(values.disciplineTags),
        emotion: parseEmotion(values.emotion),
        plannedRisk: values.plannedRisk.trim() !== '' && Number.isFinite(risk) && risk >= 0 ? risk : 0,
        fee: values.fee.trim() !== '' && Number.isFinite(fee) && fee >= 0 ? fee : 0,
        chartUrl: values.chartUrl.trim(),
      };
    },
    [values, openAmount]
  );

  return {
    values,
    set,
    setGrader,
    reset,
    load,
    openAmount,
    suggestedOpenAmount,
    rMultiple,
    level,
    buildPayload,
  };
}
