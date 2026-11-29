import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getSupabase, toPublicError } from '@/lib/supabase';
import {
  defaultRiskGuard,
  normalizeQuickOptions,
  quickOptionsInputSchema,
  type QuickOptionsData,
} from '@/lib/quickOptions';

/**
 * 快捷配置（快捷标的 / 交易方向 / 常用策略）与每日风控护栏的读写。
 *
 * 兼容降级：若尚未执行 005_risk_and_chart.sql（缺 strategies / risk_guard 列），
 * 自动回退只读写 symbols / directions，确保旧库也能正常工作。
 */

const UID_COOKIE = 'tn_uid';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function isUndefinedTable(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  if (!e) return false;
  const text = `${e.code ?? ''} ${e.message ?? ''}`.toLowerCase();
  return text.includes('42p01') || text.includes('does not exist');
}

function isMissingColumn(error: unknown): boolean {
  const e = error as { code?: string; message?: string; details?: string } | null;
  if (!e) return false;
  const text = `${e.code ?? ''} ${e.message ?? ''} ${e.details ?? ''}`.toLowerCase();
  return (
    text.includes('42703') ||
    text.includes('does not exist') ||
    text.includes('could not find') ||
    text.includes('schema cache')
  );
}

function notReady() {
  return NextResponse.json(
    { error: '云端存储尚未初始化，请先执行迁移脚本 assets/migrations/003_quick_options.sql' },
    { status: 501 }
  );
}

function toPayload(
  row: {
    symbols: unknown;
    directions: unknown;
    strategies?: unknown;
    risk_guard?: unknown;
    updated_at: string;
  },
  fallback?: QuickOptionsData
) {
  const { value } = normalizeQuickOptions({
    symbols: row.symbols,
    directions: row.directions,
    strategies: row.strategies ?? fallback?.strategies,
    riskGuard: row.risk_guard ?? fallback?.riskGuard,
  });
  return {
    symbols: value.symbols,
    directions: value.directions,
    strategies: value.strategies,
    riskGuard: value.riskGuard,
    updatedAt: Date.parse(row.updated_at) || 0,
  };
}

async function resolveUid(): Promise<string> {
  const store = await cookies();
  const existing = store.get(UID_COOKIE)?.value;
  if (existing) return existing;

  const uid = randomId();
  store.set({
    name: UID_COOKIE,
    value: uid,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  });
  return uid;
}

export async function GET() {
  try {
    const uid = await resolveUid();
    const sb = getSupabase();

    let { data, error } = await sb
      .from('user_preferences')
      .select('symbols, directions, strategies, risk_guard, updated_at')
      .eq('uid', uid)
      .maybeSingle();

    // 迁移 005 尚未执行时，退回只查 003 的列
    if (error && !isUndefinedTable(error) && isMissingColumn(error)) {
      const legacy = await sb
        .from('user_preferences')
        .select('symbols, directions, updated_at')
        .eq('uid', uid)
        .maybeSingle();
      data = legacy.data as typeof data;
      error = legacy.error;
    }

    if (error) {
      if (isUndefinedTable(error)) return notReady();
      return NextResponse.json(
        { error: toPublicError(error, 'Failed to load preferences') },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json({
        symbols: [],
        directions: [],
        strategies: [],
        riskGuard: defaultRiskGuard(),
        updatedAt: 0,
      });
    }

    return NextResponse.json(toPayload(data));
  } catch (error) {
    console.error('Error loading preferences:', error);
    return NextResponse.json(
      { error: toPublicError(error, 'Failed to load preferences') },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const parsed = quickOptionsInputSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: '请求参数不合法' }, { status: 400 });
    }

    const { value } = normalizeQuickOptions(parsed.data);
    const uid = await resolveUid();
    const sb = getSupabase();
    const nowIso = new Date().toISOString();

    let { data, error } = await sb
      .from('user_preferences')
      .upsert(
        {
          uid,
          symbols: value.symbols,
          directions: value.directions,
          strategies: value.strategies,
          risk_guard: value.riskGuard,
          updated_at: nowIso,
        },
        { onConflict: 'uid' }
      )
      .select('symbols, directions, strategies, risk_guard, updated_at')
      .single();

    if (error && !isUndefinedTable(error) && isMissingColumn(error)) {
      const legacy = await sb
        .from('user_preferences')
        .upsert(
          {
            uid,
            symbols: value.symbols,
            directions: value.directions,
            updated_at: nowIso,
          },
          { onConflict: 'uid' }
        )
        .select('symbols, directions, updated_at')
        .single();
      data = legacy.data as typeof data;
      error = legacy.error;
    }

    if (error) {
      if (isUndefinedTable(error)) return notReady();
      return NextResponse.json(
        { error: toPublicError(error, 'Failed to save preferences') },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json({ ...value, updatedAt: Date.parse(nowIso) || 0 });
    }

    return NextResponse.json(toPayload(data, value));
  } catch (error) {
    console.error('Error saving preferences:', error);
    return NextResponse.json(
      { error: toPublicError(error, 'Failed to save preferences') },
      { status: 500 }
    );
  }
}
