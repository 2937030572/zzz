import { z } from 'zod';
import {
  defaultRiskGuard,
  type QuickOptionsData,
} from './quickOptions';
import {
  accountSchema,
  tradeSchema,
  fundRecordSchema,
  type Account,
  type Trade,
  type FundRecord,
  type CreateTradeInput,
  type UpdateTradeInput,
  type CreateFundRecordInput,
  type Currency,
} from './schema';

const API_BASE = '/api';

/** 统一请求封装：解析 JSON、提取错误信息、校验响应结构 */
async function request<T>(
  path: string,
  init: RequestInit | undefined,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    });
  } catch {
    throw new Error('网络连接失败，请检查网络后重试');
  }

  const text = await res.text();
  let payload: unknown = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`服务端返回异常 (${res.status})`);
    }
  }

  if (!res.ok) {
    const msg =
      payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `请求失败 (${res.status})`;
    throw new Error(msg);
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('服务端返回的数据格式异常');
  }
  return parsed.data;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') search.append(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
};

// ── 响应结构 ────────────────────────────────────────────────────────────────

const accountsRes = z.object({ accounts: z.array(accountSchema) });
const balanceRes = z.object({ balance: z.number() });
const tradesRes = z.object({
  trades: z.array(tradeSchema),
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().optional(),
  total: z.number().int().nonnegative().optional(),
});
const tradeWriteRes = z.object({ trade: tradeSchema, balance: z.number() });
const tradeImportRes = z.object({
  importedTrades: z.number().int().nonnegative(),
  importedFundRecords: z.number().int().nonnegative(),
  balance: z.number(),
});
const fundRecordsRes = z.object({ records: z.array(fundRecordSchema) });
const fundWriteRes = z.object({ record: fundRecordSchema, balance: z.number() });
const deleteRes = z.object({ success: z.boolean(), balance: z.number() });

const preferencesRes = z.object({
  symbols: z.array(z.string()),
  directions: z.array(z.string()),
  strategies: z.array(z.string()).default([]),
  riskGuard: z
    .object({
      enabled: z.boolean().default(false),
      dailyMaxLoss: z.number().default(0),
      dailyMaxLossByCurrency: z.object({
        USD: z.number().default(0),
        CNY: z.number().default(0),
      }).default({ USD: 0, CNY: 0 }),
      dailyMaxTrades: z.number().default(0),
      maxLossStreak: z.number().default(3),
    })
    .default(defaultRiskGuard()),
  /** 服务端时钟的时间戳；0 表示该用户尚未保存过任何配置 */
  updatedAt: z.number(),
});
const fundPlanSchema = z.object({
  id: z.number(), uid: z.string(), month: z.string(), total_assets: z.union([z.string(), z.number()]),
  investment_percent: z.union([z.string(), z.number()]), investment_amount: z.union([z.string(), z.number()]),
  usd_cny_rate: z.union([z.string(), z.number()]).nullable().optional(),
  allocations: z.array(z.object({ id: z.string(), name: z.string(), percent: z.number(), amount: z.number().optional() })),
  edit_count: z.number(), confirmed: z.boolean(), rollover: z.unknown().nullable(), weekly_checkin: z.record(z.boolean()).default({}), updated_at: z.string(),
});
const fundPlanGetRes = z.object({
  plan: fundPlanSchema.nullable(),
  month: z.string(),
  monthlyRealizedPnl: z.object({ usd: z.number(), cny: z.number(), hasUsdAccounts: z.boolean() }),
});
const fundPlanRes = z.object({ plan: fundPlanSchema.nullable() });
const exchangeRateRes = z.object({ rate: z.number().positive(), base: z.string(), quote: z.string(), updatedAt: z.string().nullable() });

// ── API ─────────────────────────────────────────────────────────────────────

export const api = {
  accounts: {
    getAll: () => request('/accounts', undefined, accountsRes),
    create: (name: string, currency: Currency = 'USD') =>
      request('/accounts', { method: 'POST', body: JSON.stringify({ name, currency }) }, z.object({ account: accountSchema })),
    update: (id: number, name: string) =>
      request('/accounts', { method: 'PUT', body: JSON.stringify({ id, name }) }, z.object({ account: accountSchema })),
    delete: (id: number) =>
      request(`/accounts${qs({ id })}`, { method: 'DELETE' }, z.object({ success: z.boolean() })),
  },

  balance: {
    get: (accountId?: number) => request(`/balance${qs({ accountId })}`, undefined, balanceRes),
  },

  trades: {
    getAll: (params?: {
      startDate?: string;
      endDate?: string;
      accountId?: number;
      keyword?: string;
      direction?: string;
      strategy?: string;
      status?: 'open' | 'closed';
      emotion?: string;
      disciplineTag?: string;
      level?: string;
      plFilter?: 'win' | 'loss';
      page?: number;
      pageSize?: number;
    }) =>
      request(`/trades${qs(params ?? {})}`, undefined, tradesRes),
    create: (data: CreateTradeInput) =>
      request('/trades', { method: 'POST', body: JSON.stringify(data) }, tradeWriteRes),
    update: (id: string, data: Omit<UpdateTradeInput, 'id'>) =>
      request('/trades', { method: 'PUT', body: JSON.stringify({ id, ...data }) }, tradeWriteRes),
    delete: (id: string, accountId?: number) =>
      request(`/trades${qs({ id, accountId })}`, { method: 'DELETE' }, deleteRes),
    importBatch: (data: {
      accountId: number;
      trades: CreateTradeInput[];
      fundRecords: CreateFundRecordInput[];
    }) =>
      request('/trades/import', { method: 'POST', body: JSON.stringify(data) }, tradeImportRes),
  },

  fundRecords: {
    getAll: (limit: number, accountId?: number) =>
      request(`/fund-records${qs({ limit, accountId })}`, undefined, fundRecordsRes),
    create: (data: CreateFundRecordInput) =>
      request('/fund-records', { method: 'POST', body: JSON.stringify(data) }, fundWriteRes),
    delete: (id: string, accountId?: number) =>
      request(`/fund-records${qs({ id, accountId })}`, { method: 'DELETE' }, deleteRes),
  },

  preferences: {
    get: () => request('/preferences', undefined, preferencesRes),
    save: (data: QuickOptionsData) =>
      request(
        '/preferences',
        { method: 'PUT', body: JSON.stringify(data) },
        preferencesRes
      ),
  },

  fundPlans: {
    get: (month: string) => request(`/fund-plans?month=${encodeURIComponent(month)}`, { cache: 'no-store' }, fundPlanGetRes),
    save: (data: { totalAssets: number; investmentPercent: number; usdCnyRate: number | null; allocations: { id: string; name: string; percent: number }[] }) =>
      request('/fund-plans', { method: 'PUT', body: JSON.stringify(data) }, fundPlanRes),
    setWeeklyCheckin: (week: string, checked: boolean) =>
      request('/fund-plans', { method: 'POST', body: JSON.stringify({ action: 'weekly-checkin', week, checked }) }, fundPlanRes),
  },
  exchangeRate: {
    usdCny: () => request('/exchange-rate', undefined, exchangeRateRes),
  },
};

export type { Account, Trade, FundRecord };
