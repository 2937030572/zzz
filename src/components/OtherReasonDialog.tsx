'use client';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import type { Trade } from '@/lib/schema';
import { getCloseReasonText } from '@/lib/format';
import { formatTradeDateTime } from '@/lib/date';
import { Money, toneOf } from './primitives';

export function OtherReasonDialog({ trades }: { trades: Trade[] }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          复盘笔记
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>交易复盘笔记</DialogTitle>
          <DialogDescription>最近 20 条写有备注或心得的交易记录</DialogDescription>
        </DialogHeader>

        <div className="max-h-[400px] space-y-2 overflow-y-auto py-2">
          {trades.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">暂无复盘笔记</p>
          ) : (
            trades.map((trade) => {
              const pl = Number(trade.profitLoss) || 0;
              return (
                <div key={trade.id} className="rounded-lg border border-border px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{trade.symbol}</span>
                      <span className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        {trade.isClosed ? getCloseReasonText(trade.closeReason) : '持有中'}
                      </span>
                    </div>
                    {trade.isClosed && (
                      <Money value={pl} tone={toneOf(pl)} signed className="text-base" />
                    )}
                  </div>
                  <div className="num mt-1 text-xs text-muted-foreground">
                    {formatTradeDateTime(trade.date, trade.openTime)}
                    {trade.strategy ? ` · ${trade.strategy}` : ''}
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm text-foreground/90">
                    {trade.remark}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
