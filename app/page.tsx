'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Toaster, toast } from 'sonner';
import { api } from '@/lib/api';
import type { Account, Currency, FundType, Trade } from '@/lib/schema';
import { DEFAULT_ACCOUNT_ID } from '@/lib/schema';
import { useTradingData } from '@/hooks/useTradingData';
import { useTradeBrowser, type TradeFilters } from '@/hooks/useTradeBrowser';
import { useTradeForm } from '@/hooks/useTradeForm';
import { useTradeStats } from '@/hooks/useTradeStats';
import { useQuickOptions } from '@/hooks/useQuickOptions';
import { evaluateRiskGuard } from '@/lib/analytics';
import { getCloseReasonText } from '@/lib/format';
import { disciplineLabel, emotionLabel, executionLabel } from '@/lib/review';
import { buildMarkdownReviewReport, buildTradesCsv } from '@/lib/exportReport';
import { daysAgoStr, todayStr } from '@/lib/date';
import { BalanceCard } from '@/components/BalanceCard';
import { CurrencyProvider } from '@/components/CurrencyContext';
import { FundPlanCard } from '@/components/FundPlanCard';
import { EquityChart } from '@/components/EquityChart';
import { ImportDialog } from '@/components/ImportDialog';
import { OtherReasonDialog } from '@/components/OtherReasonDialog';
import { PnlCalendar } from '@/components/PnlCalendar';
import { QuickOptionsDialog, type QuickDialogTab } from '@/components/QuickOptionsDialog';
import { RiskGuardBanner } from '@/components/RiskGuardBanner';
import { StatsPanel } from '@/components/StatsPanel';
import { TradeDialog } from '@/components/TradeDialog';
import { TradeTable } from '@/components/TradeTable';

type DialogMode = 'create' | 'edit' | 'view' | null;

function toMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function downloadBlob(content: string, mime: string, filename: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function TradingApp() {
  const data = useTradingData(DEFAULT_ACCOUNT_ID);
  const form = useTradeForm(data.balance);
  const stats = useTradeStats(data.trades, data.fundRecords);
  const quick = useQuickOptions();

  const [mode, setMode] = useState<DialogMode>(null);
  const [editing, setEditing] = useState<Trade | null>(null);
  const [busy, setBusy] = useState(false);
  const [quickTab, setQuickTab] = useState<QuickDialogTab>('symbols');
  const [quickOpen, setQuickOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [tradeRevision, setTradeRevision] = useState(0);
  const tableSectionRef = useRef<HTMLDivElement>(null);

  const { currentAccountId, loadData, refreshAccounts } = data;
  const accounts: Account[] = data.accounts;
  const currentAccount = accounts.find((account) => account.id === currentAccountId);
  const currentAccountName = currentAccount?.name ?? `账户 ${currentAccountId}`;
  const currentCurrency: Currency = currentAccount?.currency ?? 'USD';
  const browser = useTradeBrowser(currentAccountId);

  const today = todayStr();
  const riskGuardStatus = useMemo(
    () => evaluateRiskGuard(data.trades, quick.riskGuard, today, currentCurrency),
    [data.trades, quick.riskGuard, today, currentCurrency]
  );

  /** 页面刷新同时更新统计数据与当前筛选页，避免两处内容不同步。 */
  const refresh = useCallback(async () => {
    setTradeRevision((revision) => revision + 1);
    await Promise.all([loadData(currentAccountId, true), browser.refresh()]);
  }, [browser, currentAccountId, loadData]);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }, []);

  const scrollToTable = useCallback(() => {
    tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // ── 快捷配置与风控 ────────────────────────────────────────────────────────

  const openQuickOptions = useCallback((tab: QuickDialogTab) => {
    setQuickTab(tab);
    setQuickOpen(true);
  }, []);

  /** 新增交易时把用户的第一个方向作为默认值预填；若触发了风控护栏则温和提醒 */
  const openCreateTrade = useCallback(() => {
    if (riskGuardStatus.triggered) {
      toast.warning(riskGuardStatus.alerts[0]?.title ?? '今日已触发风控护栏，请谨慎开仓');
    }
    form.reset({ direction: quick.directions[0] ?? '' });
    setEditing(null);
    setMode('create');
  }, [form, quick.directions, riskGuardStatus]);

  // ── 账户 ──────────────────────────────────────────────────────────────────

  const handleCreateAccount = async (name: string, currency: Currency) => {
    await run(async () => {
      try {
        const res = await api.accounts.create(name, currency);
        await refreshAccounts();
        data.setCurrentAccountId(res.account.id);
        toast.success('账户已创建');
      } catch (error) {
        toast.error(toMessage(error, '创建账户失败'));
        throw error;
      }
    });
  };

  const handleUpdateAccount = async (id: number, name: string) => {
    await run(async () => {
      try {
        await api.accounts.update(id, name);
        await refreshAccounts();
        toast.success('账户已更新');
      } catch (error) {
        toast.error(toMessage(error, '更新账户失败'));
        throw error;
      }
    });
  };

  const handleDeleteAccount = async (id: number) => {
    await run(async () => {
      try {
        await api.accounts.delete(id);
        await refreshAccounts();
        toast.success('账户已删除');
      } catch (error) {
        toast.error(toMessage(error, '删除账户失败'));
        throw error;
      }
    });
  };

  // ── 出入金 ────────────────────────────────────────────────────────────────

  const handleSubmitFund = async (type: FundType, amount: number, date: string) => {
    await run(async () => {
      try {
        const res = await api.fundRecords.create({
          type,
          amount,
          date,
          accountId: currentAccountId,
        });
        data.applyFundSaved(res.record, res.balance);
        toast.success(type === 'deposit' ? '入金已记录' : '出金已记录');
      } catch (error) {
        toast.error(toMessage(error, '操作失败'));
      }
    });
  };

  const handleDeleteFundRecord = async (id: string) => {
    await run(async () => {
      try {
        const res = await api.fundRecords.delete(id, currentAccountId);
        data.applyFundDeleted(id, res.balance);
        toast.success('记录已删除');
      } catch (error) {
        toast.error(toMessage(error, '删除失败'));
      }
    });
  };

  // ── 交易 ──────────────────────────────────────────────────────────────────

  const handleEditTrade = (trade: Trade) => {
    form.load(trade);
    setEditing(trade);
    setMode('edit');
  };

  const handleQuickCloseTrade = (trade: Trade) => {
    form.load(trade, { quickClose: true });
    setEditing(trade);
    setMode('edit');
  };

  const handleViewTrade = (trade: Trade) => {
    form.load(trade);
    setEditing(trade);
    setMode('view');
  };

  const handleSubmitTrade = async () => {
    if (!form.values.symbol.trim()) {
      toast.error('请填写交易品种');
      return;
    }
    if (form.values.isClosed && !form.values.profitLoss.trim()) {
      toast.error('已平仓时盈亏金额为必填项');
      return;
    }
    const pl = Number(form.values.profitLoss);
    if (form.values.isClosed && !Number.isFinite(pl)) {
      toast.error('盈亏金额必须是有效数字');
      return;
    }
    const chartUrl = form.values.chartUrl.trim();
    if (chartUrl && !/^https?:\/\/.+/i.test(chartUrl)) {
      toast.error('图表链接必须以 http:// 或 https:// 开头');
      return;
    }

    await run(async () => {
      try {
        if (mode === 'edit' && editing) {
          const res = await api.trades.update(
            editing.id,
            form.buildPayload('edit', currentAccountId)
          );
          data.applyTradeSaved(res.trade, res.balance);
          setTradeRevision((revision) => revision + 1);
          await browser.refresh();
          toast.success('交易已更新');
        } else {
          const res = await api.trades.create(form.buildPayload('create', currentAccountId));
          data.applyTradeSaved(res.trade, res.balance);
          setTradeRevision((revision) => revision + 1);
          await browser.refresh();
          toast.success('交易已记录');
        }
        form.reset();
        setEditing(null);
        setMode(null);
      } catch (error) {
        toast.error(toMessage(error, '保存失败'));
      }
    });
  };

  const handleDeleteTrade = async (id: string) => {
    await run(async () => {
      try {
        const res = await api.trades.delete(id, currentAccountId);
        data.applyTradeDeleted(id, res.balance);
        setTradeRevision((revision) => revision + 1);
        await browser.refresh();
        toast.success('交易已删除');
      } catch (error) {
        toast.error(toMessage(error, '删除失败'));
      }
    });
  };

  // ── 筛选联动 & 日历钻取 ───────────────────────────────────────────────────

  const handleQuickRange = useCallback(
    (days: number) => {
      stats.setFilterStartDate(daysAgoStr(days - 1));
      stats.setFilterEndDate(todayStr());
    },
    [stats]
  );

  const handleSyncDatesToTable = useCallback(() => {
    browser.updateFilters({
      startDate: stats.filterStartDate,
      endDate: stats.filterEndDate,
    });
    scrollToTable();
  }, [browser, scrollToTable, stats.filterEndDate, stats.filterStartDate]);

  const handleDrillDown = useCallback(
    (patch: Partial<TradeFilters>) => {
      browser.replaceFilters(patch);
      scrollToTable();
    },
    [browser, scrollToTable]
  );

  const handleSelectCalendarDay = useCallback(
    (date: string) => {
      stats.setFilterStartDate(date);
      stats.setFilterEndDate(date);
      browser.replaceFilters({ startDate: date, endDate: date });
      scrollToTable();
    },
    [browser, scrollToTable, stats]
  );

  // ── 导出 ──────────────────────────────────────────────────────────────────

  const handleCopyMarkdownReport = async () => {
    const md = buildMarkdownReviewReport({
      accountName: currentAccountName,
      startDate: stats.filterStartDate,
      endDate: stats.filterEndDate,
      balance: data.balance,
      stats: stats.filteredStats,
      tradingDrawdown: stats.tradingDrawdown,
      attribution: stats.attribution,
      trades: stats.filteredTrades,
      currency: currentCurrency,
    });
    setExportOpen(false);
    try {
      await navigator.clipboard.writeText(md);
      toast.success('已复制 Markdown 复盘报告，可直接粘贴给 AI 或笔记软件');
    } catch {
      downloadBlob(md, 'text/markdown;charset=utf-8', `交易复盘_${todayStr()}.md`);
      toast.success('已导出 Markdown 复盘报告');
    }
  };

  const handleExportCsv = () => {
    const csv = buildTradesCsv(stats.filteredTrades, currentCurrency);
    setExportOpen(false);
    downloadBlob(csv, 'text/csv;charset=utf-8', `交易笔记_${todayStr()}.csv`);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      accountId: currentAccountId,
      currency: currentCurrency,
      balance: data.balance,
      totalDeposit: stats.totalDeposit,
      totalWithdraw: stats.totalWithdraw,
      trades: data.trades.map((t) => ({
        交易品种: t.symbol,
        交易方向: t.direction || '未指定',
        入场策略: t.strategy,
        仓位: `${t.position}%`,
        开仓金额: t.openAmount,
        计划风险: t.plannedRisk,
        手续费: t.fee,
        开仓时间: `${t.date} ${t.openTime}`,
        平仓原因: getCloseReasonText(t.closeReason, t.remark),
        备注: t.remark,
        图表链接: t.chartUrl,
        盈亏金额: t.profitLoss,
        状态: t.isClosed ? '已平仓' : '持有中',
        执行度: executionLabel(t.executionScore),
        纪律标签: t.disciplineTags.map(disciplineLabel).join('、') || '无',
        情绪状态: emotionLabel(t.emotion),
        日期: t.date,
      })),
      fundRecords: data.fundRecords.map((r) => ({
        类型: r.type === 'deposit' ? '入金' : '出金',
        金额: r.amount,
        日期: r.date,
      })),
    };

    setExportOpen(false);
    downloadBlob(
      JSON.stringify(payload, null, 2),
      'application/json',
      `交易笔记_${todayStr()}.json`
    );
  };

  return (
    <CurrencyProvider currency={currentCurrency}>
    <main className="app-shell w-full min-w-0 px-3 py-4 sm:px-5 sm:py-6 lg:px-8 lg:py-8 2xl:px-12">
      <Toaster position="top-center" richColors closeButton />
      <header className="app-header mb-6 flex flex-wrap items-end justify-between gap-4 px-5 py-5 sm:px-6">
        <div className="relative z-10">
          <p className="eyebrow">
            <Activity className="h-3.5 w-3.5 text-up" />
            Trading journal
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">交易笔记</h1>
          <p className="num mt-1.5 text-sm text-muted-foreground">
            {today} · 记录、归因、迭代
          </p>
        </div>
        <div className="relative z-10 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => openQuickOptions('riskGuard')}
          >
            <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
            风控 / 模板
          </Button>
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={data.loading}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            刷新
          </Button>
          <Popover open={exportOpen} onOpenChange={setExportOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm">
                <Download className="mr-1.5 h-3.5 w-3.5" />
                导入 / 导出
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-60 p-1.5">
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => void handleCopyMarkdownReport()}
                  className="flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-left text-xs hover:bg-muted"
                >
                  <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                  <div>
                    <div className="font-medium">复制复盘报告 (MD)</div>
                    <div className="text-[11px] text-muted-foreground">
                      含归因与笔记，可粘贴给 AI
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-left text-xs hover:bg-muted"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-muted-foreground" />
                  <div>
                    <div className="font-medium">导出 CSV 表格</div>
                    <div className="text-[11px] text-muted-foreground">Excel 直接打开当前区间</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-left text-xs hover:bg-muted"
                >
                  <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                  <div>
                    <div className="font-medium">导出 JSON 备份</div>
                    <div className="text-[11px] text-muted-foreground">含出入金全量原始数据</div>
                  </div>
                </button>
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    setImportOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-left text-xs hover:bg-muted"
                >
                  <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                  <div>
                    <div className="font-medium">导入 / 恢复数据</div>
                    <div className="text-[11px] text-muted-foreground">
                      支持 JSON 备份或 CSV 批量导入
                    </div>
                  </div>
                </button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </header>

      <RiskGuardBanner
        status={riskGuardStatus}
        onConfigure={() => openQuickOptions('riskGuard')}
      />

      {data.error && (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
          <span className="text-destructive">{data.error}</span>
          <Button variant="outline" size="sm" onClick={() => void loadData(currentAccountId)}>
            重试
          </Button>
        </div>
      )}

      {data.loading ? (
        <div className="space-y-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-32 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          <FundPlanCard accountId={currentAccountId} currency={currentCurrency} tradeRevision={tradeRevision} />
          <BalanceCard
            balance={data.balance}
            currency={currentCurrency}
            totalDeposit={stats.totalDeposit}
            totalWithdraw={stats.totalWithdraw}
            fundRecords={data.fundRecords}
            accounts={accounts}
            currentAccountId={currentAccountId}
            onSelectAccount={data.setCurrentAccountId}
            onCreateAccount={handleCreateAccount}
            onUpdateAccount={handleUpdateAccount}
            onDeleteAccount={handleDeleteAccount}
            onSubmitFund={handleSubmitFund}
            onDeleteFundRecord={handleDeleteFundRecord}
          />

          <EquityChart balance={data.balance} chartData={stats.chartData} />

          <PnlCalendar
            dailyPnlMap={stats.dailyPnlMap}
            selectedStartDate={stats.filterStartDate}
            selectedEndDate={stats.filterEndDate}
            onSelectDay={handleSelectCalendarDay}
          />

          <StatsPanel
            periodSelections={stats.periodSelections}
            setPeriodSelections={stats.setPeriodSelections}
            periodStats={stats.periodStats}
            filterStartDate={stats.filterStartDate}
            filterEndDate={stats.filterEndDate}
            setFilterStartDate={stats.setFilterStartDate}
            setFilterEndDate={stats.setFilterEndDate}
            dateRangeInvalid={stats.dateRangeInvalid}
            onQuickRange={handleQuickRange}
            onSyncDatesToTable={handleSyncDatesToTable}
            onDrillDown={handleDrillDown}
            stats={stats.filteredStats}
            attribution={stats.attribution}
            tradeCount={stats.filteredTrades.length}
            maxDrawdown={stats.maxDrawdown}
            tradingDrawdown={stats.tradingDrawdown}
            streaks={stats.streaks}
          />

          <div ref={tableSectionRef}>
            <TradeTable
              trades={browser.trades}
              total={browser.total}
              page={browser.page}
              pageSize={browser.pageSize}
              filters={browser.filters}
              loading={browser.loading}
              error={browser.error}
              symbols={quick.symbols}
              directions={quick.directions}
              openTradesCount={stats.openTradesCount}
              onFilterChange={browser.updateFilters}
              onClearFilters={browser.clearFilters}
              onPageChange={browser.setPage}
              onRetry={() => void browser.refresh()}
              onEdit={handleEditTrade}
              onQuickClose={handleQuickCloseTrade}
              onView={handleViewTrade}
              onDelete={handleDeleteTrade}
              action={
                <div className="flex gap-2">
                  <OtherReasonDialog trades={stats.otherReasonTrades} />
                  <Button size="sm" onClick={openCreateTrade}>
                    记一笔
                  </Button>
                </div>
              }
            />
          </div>
        </div>
      )}

      <TradeDialog
        key={mode ?? 'closed'}
        open={mode !== null}
        onOpenChange={(open) => {
          if (!open) {
            setMode(null);
            setEditing(null);
            form.reset();
          }
        }}
        mode={mode ?? 'create'}
        form={form}
        busy={busy}
        onSubmit={handleSubmitTrade}
        onRequestEdit={() => setMode('edit')}
        symbols={quick.symbols}
        directions={quick.directions}
        strategies={quick.strategies}
        onManageQuickOptions={openQuickOptions}
      />

      {quickOpen && (
        <QuickOptionsDialog
          open
          onOpenChange={setQuickOpen}
          data={quick.raw}
          syncError={quick.syncError}
          initialTab={quickTab}
          onSave={quick.save}
        />
      )}

      {importOpen && (
        <ImportDialog
          open
          onOpenChange={setImportOpen}
          accountId={currentAccountId}
          accountName={currentAccountName}
          existingTrades={data.trades}
          existingFundRecords={data.fundRecords}
          onImported={refresh}
        />
      )}
    </main>
    </CurrencyProvider>
  );
}
