'use client';

import { useMemo, useState } from 'react';
import { FileUp, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { parseImportContent } from '@/lib/importTrades';
import type { FundRecord, Trade } from '@/lib/schema';
import { cn } from '@/lib/utils';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountId: number;
  accountName: string;
  existingTrades: Trade[];
  existingFundRecords: FundRecord[];
  onImported: () => Promise<void>;
}

export function ImportDialog({
  open,
  onOpenChange,
  accountId,
  accountName,
  existingTrades,
  existingFundRecords,
  onImported,
}: Props) {
  const [format, setFormat] = useState<'json' | 'csv'>('json');
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importing, setImporting] = useState(false);

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseImportContent({
      text: rawText,
      format,
      accountId,
      existingTrades,
      existingFundRecords,
    });
  }, [accountId, existingFundRecords, existingTrades, format, rawText]);

  const tradesToImport = useMemo(() => {
    if (!parsed) return [];
    return skipDuplicates ? parsed.trades : [...parsed.trades, ...parsed.duplicateTrades];
  }, [parsed, skipDuplicates]);

  const fundsToImport = useMemo(() => {
    if (!parsed) return [];
    return skipDuplicates
      ? parsed.fundRecords
      : [...parsed.fundRecords, ...parsed.duplicateFundRecords];
  }, [parsed, skipDuplicates]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    if (file.name.toLowerCase().endsWith('.csv')) setFormat('csv');
    else if (file.name.toLowerCase().endsWith('.json')) setFormat('json');
    const content = await file.text();
    setRawText(content);
  };

  const handleImport = async () => {
    if (tradesToImport.length === 0 && fundsToImport.length === 0) {
      toast.error('没有可导入的有效记录');
      return;
    }
    setImporting(true);
    try {
      const res = await api.trades.importBatch({
        accountId,
        trades: tradesToImport,
        fundRecords: fundsToImport,
      });
      await onImported();
      toast.success(
        `导入完成：${res.importedTrades} 笔交易${
          res.importedFundRecords > 0 ? `，${res.importedFundRecords} 笔出入金` : ''
        }`
      );
      setRawText('');
      setFileName('');
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[86vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>导入 / 恢复数据</DialogTitle>
          <DialogDescription>
            从本工具导出的 JSON 备份或 CSV 表格恢复到「{accountName}」，支持自动去重校验。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="flex gap-1 rounded-lg border border-border bg-muted/40 p-1">
            {(
              [
                { id: 'json', label: 'JSON 备份（含出入金）' },
                { id: 'csv', label: 'CSV 表格' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFormat(opt.id)}
                className={cn(
                  'flex-1 rounded-md px-3 py-1.5 text-xs transition-colors',
                  format === opt.id
                    ? 'bg-background font-medium text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            <Label htmlFor="import-file" className="text-xs">
              选择文件（.json / .csv）
            </Label>
            <label
              htmlFor="import-file"
              className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border px-4 py-4 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
            >
              <FileUp className="h-4 w-4" />
              <span>{fileName ? `已选择：${fileName}` : '点击选择本地 JSON 或 CSV 文件'}</span>
              <input
                id="import-file"
                type="file"
                accept=".json,.csv,application/json,text/csv"
                onChange={(e) => void handleFileChange(e)}
                className="sr-only"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="import-raw" className="text-xs">
              或直接粘贴文本内容
            </Label>
            <Textarea
              id="import-raw"
              rows={5}
              placeholder={
                format === 'json'
                  ? '粘贴导出的 JSON 内容（包含 trades / fundRecords）'
                  : '粘贴 CSV 内容（第一行为表头，如：日期,交易品种,盈亏金额...）'
              }
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              className="font-mono text-xs"
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <div>
              <Label htmlFor="skip-dup" className="text-xs font-medium">
                跳过疑似重复记录
              </Label>
              <p className="text-[11px] text-muted-foreground">
                按日期、时间、品种、金额比对当前账户已有记录
              </p>
            </div>
            <Switch
              id="skip-dup"
              checked={skipDuplicates}
              onCheckedChange={setSkipDuplicates}
            />
          </div>

          {parsed && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  可导入交易：<strong className="num">{tradesToImport.length}</strong> 笔
                </span>
                {format === 'json' && (
                  <span>
                    可导入出入金：<strong className="num">{fundsToImport.length}</strong> 笔
                  </span>
                )}
                {(parsed.duplicateTrades.length > 0 || parsed.duplicateFundRecords.length > 0) && (
                  <span className="text-muted-foreground">
                    疑似重复：
                    <span className="num">
                      {parsed.duplicateTrades.length + parsed.duplicateFundRecords.length}
                    </span>{' '}
                    条{skipDuplicates ? '（已跳过）' : '（将一并导入）'}
                  </span>
                )}
                {parsed.errors.length > 0 && (
                  <span className="text-down">
                    校验失败：<strong className="num">{parsed.errors.length}</strong> 条
                  </span>
                )}
              </div>

              {parsed.errors.length > 0 && (
                <ul className="max-h-28 space-y-0.5 overflow-y-auto border-t border-border pt-2 text-[11px] text-down">
                  {parsed.errors.slice(0, 10).map((err, i) => (
                    <li key={i}>
                      第 {err.row} 行：{err.message}
                    </li>
                  ))}
                  {parsed.errors.length > 10 && (
                    <li>其余 {parsed.errors.length - 10} 条错误未展开</li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            disabled={importing || (tradesToImport.length === 0 && fundsToImport.length === 0)}
            onClick={() => void handleImport()}
          >
            <Upload className="mr-1.5 h-3.5 w-3.5" />
            {importing ? '导入中…' : '确认导入'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
