'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import {
  DEFAULT_DIRECTIONS,
  DEFAULT_STRATEGIES,
  DEFAULT_SYMBOLS,
  defaultQuickOptions,
  defaultRiskGuard,
  normalizeQuickOptions,
  readLocalQuickOptions,
  writeLocalQuickOptions,
  type QuickOptionsData,
} from '@/lib/quickOptions';

export interface SaveQuickOptionsResult {
  /** 是否已写入云端；false 表示只落了本机（后续会自动补推） */
  ok: boolean;
  /** 保存时被自动忽略 / 修正的内容 */
  warnings: string[];
  error?: string;
}

/**
 * 快捷配置（标的 / 方向 / 常用策略）与每日风控护栏的读取和持久化。
 *
 * 读取顺序：本机缓存（同步、零延迟）→ 云端（异步、按 uid 隔离）。
 * 云端不可用或 005 迁移未执行时，本地缓存仍然保留完整配置。
 */
export function useQuickOptions() {
  const [data, setData] = useState<QuickOptionsData>(() => defaultQuickOptions());
  const [configured, setConfigured] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const syncedAtRef = useRef(0);
  const applySyncedAt = useCallback((value: number) => {
    syncedAtRef.current = value;
  }, []);

  useEffect(() => {
    let cancelled = false;

    const sync = async () => {
      const local = readLocalQuickOptions();
      if (local) {
        if (cancelled) return;
        setData(local.data);
        setConfigured(true);
        applySyncedAt(local.syncedAt);
      }

      try {
        const remote = await api.preferences.get();
        if (cancelled) return;

        const remoteExists = remote.updatedAt > 0;
        const dirty = local?.dirty ?? false;

        if (dirty && local) {
          const saved = await api.preferences.save(local.data);
          if (cancelled) return;
          const next: QuickOptionsData = {
            symbols: saved.symbols,
            directions: saved.directions,
            strategies: saved.strategies.length > 0 ? saved.strategies : local.data.strategies,
            riskGuard: saved.riskGuard.enabled ? saved.riskGuard : local.data.riskGuard,
          };
          setData(next);
          setConfigured(true);
          applySyncedAt(saved.updatedAt);
          writeLocalQuickOptions(next, saved.updatedAt, false);
        } else if (remoteExists && (!local || remote.updatedAt > local.syncedAt)) {
          const next: QuickOptionsData = {
            symbols: remote.symbols,
            directions: remote.directions,
            strategies:
              remote.strategies.length > 0
                ? remote.strategies
                : (local?.data.strategies ?? [...DEFAULT_STRATEGIES]),
            riskGuard: remote.riskGuard.enabled
              ? remote.riskGuard
              : (local?.data.riskGuard ?? defaultRiskGuard()),
          };
          setData(next);
          setConfigured(true);
          applySyncedAt(remote.updatedAt);
          writeLocalQuickOptions(next, remote.updatedAt, false);
        }

        if (!cancelled) setSyncError(null);
      } catch (error) {
        if (cancelled) return;
        setSyncError(error instanceof Error ? error.message : '云端同步不可用');
      }
    };

    void sync();
    return () => {
      cancelled = true;
    };
  }, [applySyncedAt]);

  const save = useCallback(
    async (next: QuickOptionsData): Promise<SaveQuickOptionsResult> => {
      const { value, warnings } = normalizeQuickOptions(next);

      setData(value);
      setConfigured(true);
      writeLocalQuickOptions(value, syncedAtRef.current, true);

      try {
        const saved = await api.preferences.save(value);
        const savedData: QuickOptionsData = {
          symbols: saved.symbols,
          directions: saved.directions,
          strategies: saved.strategies,
          riskGuard: saved.riskGuard,
        };
        setData(savedData);
        applySyncedAt(saved.updatedAt);
        setSyncError(null);
        writeLocalQuickOptions(savedData, saved.updatedAt, false);
        return { ok: true, warnings };
      } catch (error) {
        const message = error instanceof Error ? error.message : '云端同步失败';
        setSyncError(message);
        return { ok: false, warnings, error: message };
      }
    },
    [applySyncedAt]
  );

  return {
    symbols: configured ? data.symbols : [...DEFAULT_SYMBOLS],
    directions: configured ? data.directions : [...DEFAULT_DIRECTIONS],
    strategies: configured ? data.strategies : [...DEFAULT_STRATEGIES],
    riskGuard: data.riskGuard,
    raw: data,
    configured,
    syncError,
    save,
  };
}
