// 상단 지수 차트 전용. 계좌·주문·모델 입력과 분리해 공개 일별 지수만 읽는다.
import {isCalendarDay, isRecordedAt} from './trading-day.js';

const SOURCES = [
  {id: 'kospi', name: '코스피', zone: 'Asia/Seoul', url: 'https://m.stock.naver.com/api/index/KOSPI/price'},
  {id: 'nasdaq', name: '나스닥', zone: 'America/New_York', url: 'https://api.stock.naver.com/index/.IXIC/price'},
];
const DAY = 86400000, TTL = 300000, LIMIT = 65, PAGE = 30;

function closePrice(raw) {
  if (typeof raw === 'string' && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw.trim()))
    raw = Number(raw.replaceAll(',', ''));
  return Number.isFinite(raw) && raw > 0 && raw <= Number.MAX_SAFE_INTEGER ? raw : null;
}

function sample(day, id) {
  const points = [];
  const base = id === 'kospi' ? 3000 : 17000;
  for (let ms = Date.parse(day); points.length < LIMIT; ms -= DAY) {
    const d = new Date(ms);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const x = ms / DAY + base;
    const value = base * (1 + 0.035 * Math.sin(x / 9) + 0.012 * Math.sin(x * 1.7));
    points.push({day: d.toISOString().slice(0, 10), value: Number(value.toFixed(2))});
  }
  return points.reverse();
}

async function loadSeries(fetcher, source, today) {
  const controller = new AbortController();
  const points = new Map();
  let incomplete = false;
  async function load() {
    // 페이지 경계에서 거래일이 겹칠 수 있으므로 날짜별로 한 점만 보관한다.
    for (let page = 1; page <= 3 && points.size < LIMIT; page++) {
      const url = source.url + '?pageSize=' + PAGE + '&page=' + page;
      const response = await fetcher(url, {redirect: 'error', signal: controller.signal});
      if (!response.ok) throw Error('index');
      const rows = await response.json();
      if (!Array.isArray(rows)) throw Error('index');
      for (const row of rows) {
        // 해외 지수의 시차가 포함된 현지 체결 시각을 UTC 날짜로 바꾸면 거래일이 달라진다.
        const at = row?.localTradedAt, value = closePrice(row?.closePrice);
        const day = isRecordedAt(at) ? at.slice(0, 10) : at;
        if (!isCalendarDay(day) || day > today || value === null || points.has(day)) continue;
        points.set(day, value);
      }
      if (rows.length < PAGE || controller.signal.aborted) break;
    }
  }
  let timer;
  try {
    await Promise.race([load(), new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(Error('timeout')); }, 4500);
    })]);
  } catch { incomplete = true; }
  finally { clearTimeout(timer); }
  const sorted = [...points].sort(([a], [b]) => a.localeCompare(b)).slice(-LIMIT);
  return {points: sorted.map(([day, value]) => ({day, value})), incomplete};
}

export function createIndices({demo = false, fetcher = fetch, now = Date.now} = {}) {
  let cache, pending, checked;
  async function refresh(time) {
    const indices = await Promise.all(SOURCES.map(async (source, i) => {
      const {id, name, zone} = source;
      const today = new Intl.DateTimeFormat('sv-SE', {timeZone: zone}).format(time);
      const {points, incomplete} = demo ? {points: sample(today, id)} : await loadSeries(fetcher, source, today);
      const previous = cache?.indices[i];
      const latest = points.at(-1);
      if (previous?.points.length && previous.points.at(-1).day <= today &&
          (!latest || previous.points.at(-1).day > latest.day ||
          (incomplete && previous.points.length > points.length)))
        return {...previous, stale: true};
      const prior = points.at(-2);
      const changePct = prior ? (latest.value / prior.value - 1) * 100 : null;
      const stale = !!incomplete || !prior || !Number.isFinite(changePct) ||
        Date.parse(today) - Date.parse(latest.day) >= 5 * DAY;
      return {id, name, points, changePct: Number.isFinite(changePct) ? changePct : null, stale};
    }));
    checked = time;
    cache = {indices, asOf: new Date(time).toISOString()};
  }
  return async () => {
    const time = Number(now());
    if (!cache || time < checked || time - checked >= TTL) {
      pending ??= refresh(time).finally(() => { pending = null; });
      await pending;
    }
    return structuredClone(cache);
  };
}
