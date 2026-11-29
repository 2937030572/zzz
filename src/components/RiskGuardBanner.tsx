'use client';

import { Settings2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { RiskGuardStatus } from '@/lib/analytics';

interface Props {
  status: RiskGuardStatus;
  onConfigure: () => void;
}

export function RiskGuardBanner({ status, onConfigure }: Props) {
  if (!status.triggered) return null;

  return (
    <div className="mb-5 rounded-xl border border-down/40 bg-down/5 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-down" />
          <div className="space-y-1">
            <div className="text-sm font-medium text-down">每日风控护栏已触发</div>
            <ul className="space-y-0.5 text-xs text-foreground/85">
              {status.alerts.map((a) => (
                <li key={a.kind}>
                  <span className="font-medium">{a.title}：</span>
                  <span className="text-muted-foreground">{a.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onConfigure}>
          <Settings2 className="mr-1 h-3.5 w-3.5" />
          调整阈值
        </Button>
      </div>
    </div>
  );
}
