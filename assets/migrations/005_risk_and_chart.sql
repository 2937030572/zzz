-- 005_risk_and_chart.sql
-- 1) trades 新增：计划风险 1R（planned_risk）、手续费（fee）、图表链接（chart_url）
-- 2) user_preferences 新增：自定义策略模板（strategies）、每日风控护栏（risk_guard）
-- 在 Supabase SQL Editor 中执行。全部使用 IF NOT EXISTS，可重复执行。

-- ── 1. trades 扩展字段 ──────────────────────────────────────────────────────

ALTER TABLE public.trades
  ADD COLUMN IF NOT EXISTS planned_risk numeric(14, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.trades
  ADD COLUMN IF NOT EXISTS fee numeric(14, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.trades
  ADD COLUMN IF NOT EXISTS chart_url text NOT NULL DEFAULT '';

ALTER TABLE public.trades
  DROP CONSTRAINT IF EXISTS trades_planned_risk_check;

ALTER TABLE public.trades
  ADD CONSTRAINT trades_planned_risk_check CHECK (planned_risk >= 0);

ALTER TABLE public.trades
  DROP CONSTRAINT IF EXISTS trades_fee_check;

ALTER TABLE public.trades
  ADD CONSTRAINT trades_fee_check CHECK (fee >= 0);

COMMENT ON COLUMN public.trades.planned_risk IS '计划止损风险（1R，USD），0 表示未设置';
COMMENT ON COLUMN public.trades.fee IS '手续费/资金费等交易成本（USD，仅用于复盘统计）';
COMMENT ON COLUMN public.trades.chart_url IS 'K线图表或复盘截图链接';

-- ── 2. user_preferences 扩展字段 ────────────────────────────────────────────

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS strategies jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS risk_guard jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.user_preferences.strategies IS '用户自定义的常用策略模板快捷项';
COMMENT ON COLUMN public.user_preferences.risk_guard IS '每日风控护栏配置（enabled / dailyMaxLoss / dailyMaxTrades / maxLossStreak）';

-- ── 3. 自检：5 列均应为 1 ───────────────────────────────────────────────────

SELECT
  (SELECT count(*) FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'trades' AND column_name = 'planned_risk') AS trades_planned_risk,
  (SELECT count(*) FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'trades' AND column_name = 'fee') AS trades_fee,
  (SELECT count(*) FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'trades' AND column_name = 'chart_url') AS trades_chart_url,
  (SELECT count(*) FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'user_preferences' AND column_name = 'strategies') AS pref_strategies,
  (SELECT count(*) FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'user_preferences' AND column_name = 'risk_guard') AS pref_risk_guard;
