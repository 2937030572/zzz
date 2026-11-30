import { NextResponse } from 'next/server';

/** USD/CNY 实时参考汇率。失败时明确返回错误，禁止静默使用旧/硬编码汇率。 */
export async function GET() {
  try {
    const response = await fetch('https://open.er-api.com/v6/latest/USD', {
      next: { revalidate: 3600 },
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`汇率服务返回 ${response.status}`);
    const result = (await response.json()) as { result?: string; rates?: { CNY?: number }; time_last_update_utc?: string };
    const rate = Number(result.rates?.CNY);
    if (result.result !== 'success' || !Number.isFinite(rate) || rate <= 0) throw new Error('汇率数据无效');
    return NextResponse.json({ rate, base: 'USD', quote: 'CNY', updatedAt: result.time_last_update_utc ?? null }, {
      headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=300' },
    });
  } catch (error) {
    console.error('Exchange rate lookup failed:', error);
    return NextResponse.json({ error: '当前无法获取 USD/CNY 汇率，请稍后刷新' }, { status: 503 });
  }
}
