-- 账户级风控金额：汇总该账户全部已平仓交易的净亏损（盈利抵扣亏损）。
-- 此 RPC 只读交易记录；未安装时，应用会退回到分页汇总，功能仍可使用。

CREATE INDEX IF NOT EXISTS trades_closed_account_idx
  ON public.trades (account_id)
  WHERE is_closed = true;

CREATE OR REPLACE FUNCTION public.fund_account_net_loss_usd(p_account_id integer)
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

GRANT EXECUTE ON FUNCTION public.fund_account_net_loss_usd(integer) TO anon, authenticated;

COMMENT ON FUNCTION public.fund_account_net_loss_usd(integer) IS
  'Returns account wide closed-trade net loss in USD, with gains offsetting losses.';
