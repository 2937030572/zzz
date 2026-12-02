-- 为每个交易账户增加币种。已有账户默认 USD，历史金额数据不做数值换算。
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'accounts_currency_check'
      AND conrelid = 'public.accounts'::regclass
  ) THEN
    ALTER TABLE public.accounts
      ADD CONSTRAINT accounts_currency_check CHECK (currency IN ('USD', 'CNY'));
  END IF;
END;
$$;

COMMENT ON COLUMN public.accounts.currency IS
  'Money denomination for trades, funding records, and balance in this account.';

CREATE INDEX IF NOT EXISTS trades_closed_account_idx
  ON public.trades (account_id)
  WHERE is_closed = true;

-- 账户内金额以其自身币种保存；返回值只表示该账户币种下的累计净亏损。
DROP FUNCTION IF EXISTS public.fund_account_net_loss_usd(integer);

CREATE OR REPLACE FUNCTION public.fund_account_net_loss(p_account_id integer)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT GREATEST(
    0::numeric,
    ROUND(-COALESCE(SUM(
      CASE
        WHEN NULLIF(BTRIM(t.profit_loss), '') ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
          THEN BTRIM(t.profit_loss)::numeric
        ELSE 0::numeric
      END
    ), 0::numeric), 2)
  )
  FROM public.trades AS t
  WHERE t.is_closed = true
    AND (
      t.account_id = p_account_id
      OR (p_account_id = 1 AND t.account_id IS NULL)
    );
$$;

GRANT EXECUTE ON FUNCTION public.fund_account_net_loss(integer) TO anon, authenticated;

COMMENT ON FUNCTION public.fund_account_net_loss(integer) IS
  'Returns account-wide closed-trade net loss in the account currency.';
