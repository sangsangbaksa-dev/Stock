// 최초 거래일 장 시작 전 계좌 잔액과 코스피 시가. 대시보드 전용.
const BASE_DAY = '2026-12-29', START_KRW = 10_000_000, KOSPI_OPEN = 5181.18;
const kstDay = ms => new Date(ms + 9 * 3600000).toISOString().slice(0,10);

export function createBenchmark(fetcher = fetch, clock = Date.now) {
  let quote = null, next = 0, pending = false;
  async function refresh(now) {
    pending = true;
    next = now + 60000;
    try {
      const res = await fetcher('https://m.stock.naver.com/api/index/KOSPI/price?pageSize=3&page=1',
        {signal: AbortSignal.timeout(5000), redirect:'error'});
      if (!res.ok) throw Error();
      const [row] = await res.json();
      const day = row.localTradedAt, price = Number(String(row.closePrice).replaceAll(',', ''));
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || day < BASE_DAY || day > kstDay(now) ||
          !Number.isFinite(price) || price <= 0) throw Error();
      quote = {day, price, at:new Date(now).toISOString()};
    } catch { quote = null; }
    finally { pending = false; }
  }
  return total => {
    const now = clock();
    if (!Number.isSafeInteger(total) || total < 0 || kstDay(now) < BASE_DAY) return null;
    if (!pending && now >= next) void refresh(now);
    const account = total / START_KRW - 1;
    const market = quote ? quote.price / KOSPI_OPEN - 1 : null;
    return {account, market, gap:market === null ? null : account - market,
      day:quote?.day, at:quote?.at, price:quote?.price};
  };
}
