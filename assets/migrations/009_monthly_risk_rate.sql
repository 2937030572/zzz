-- 保存手动 USD/CNY 汇率，并加速本月所有账户的已平仓盈亏汇总。
-- 在 Supabase SQL Editor 中执行；已有资金规划的汇率保持 NULL，由用户自行填写。

ALTER TABLE public.fund_plans
  ADD COLUMN IF NOT EXISTS usd_cny_rate numeric(12, 6);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fund_plans_usd_cny_rate_check'
      AND conrelid = 'public.fund_plans'::regclass
  ) THEN
    ALTER TABLE public.fund_plans
      ADD CONSTRAINT fund_plans_usd_cny_rate_check
      CHECK (usd_cny_rate IS NULL OR usd_cny_rate BETWEEN 0.000001 AND 1000);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS trades_closed_date_account_idx
  ON public.trades (date, account_id)
  WHERE is_closed = true;

COMMENT ON COLUMN public.fund_plans.usd_cny_rate IS
  'User-entered CNY value for 1 USD, used to convert monthly USD account PnL.';
