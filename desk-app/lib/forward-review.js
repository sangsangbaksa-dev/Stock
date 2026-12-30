// 장중 AI 매수 초안을 뒤에 확정된 일봉으로만 검사한다.
// 별도 시세 조회가 없으며 이 통계는 판단, 수량, 승인에 입력되지 않는다.
import {ROUND_TRIP_BPS, simulatedCost} from './trading-cost.js';
import {isCalendarDay as dateOK} from './trading-day.js';

const RETAIN_DAYS = 90, MAX_WAIT_DAYS = 21;
const age = (then, now) => (Date.parse(now) - Date.parse(then)) / 86400000;
const symbolOK = s => typeof s === 'string' && /^\d{6}$/.test(s);
const positive = n => Number.isSafeInteger(n) && n > 0;
const keyOf = row => row.day + '/' + row.symbol;

function storedEntries(items, today) {
  const result = new Map();
  for (const item of items) {
    if (!dateOK(item?.day) || !symbolOK(item.symbol) || !['passed','deferred'].includes(item.group) ||
        age(item.day, today) < 0 || age(item.day, today) >= RETAIN_DAYS || result.has(keyOf(item))) continue;
    const row = {day: item.day, symbol: item.symbol, group: item.group, status: 'pending'};
    if (item.costWatch === true && item.group === 'passed') row.costWatch = true;
    if (item.status === 'missing') row.status = 'missing';
    if (item.status === 'scored' && Number.isFinite(item.netBps) && Number.isSafeInteger(Math.trunc(item.netBps)) && dateOK(item.exitDay) &&
        item.day < item.exitDay && item.exitDay < today)
      Object.assign(row, {status: 'scored', netBps: item.netBps, exitDay: item.exitDay});
    result.set(keyOf(row), row);
  }
  return result;
}

function completedBars(series, today, sessions) {
  const allDays = new Set(sessions.filter(d => dateOK(d) && d < today)), bySymbol = new Map();
  for (const [symbol, bars] of series) {
    if (!symbolOK(symbol) || !Array.isArray(bars)) continue;
    const table = new Map();
    for (const b of bars) {
      if (!dateOK(b?.date) || b.date >= today) continue;
      allDays.add(b.date);
      table.set(b.date, table.has(b.date) ? null : b);
    }
    bySymbol.set(symbol, table);
  }
  return {days: [...allDays].sort(), bySymbol};
}

function score(row, {days, bySymbol}, today) {
  const index = days.indexOf(row.day);
  if (index >= 0 && days[index + 6]) {
    // 종목의 일봉이 비면 보유 기간을 임의로 늘리지 않는다. 감시 종목의 공통 시계에 맞춘다.
    const table = bySymbol.get(row.symbol);
    const bars = days.slice(index, index + 7).map(d => table?.get(d));
    if (bars.every(b => b && positive(b.close))) {
      const entry = bars[1], exit = bars[6];
      if (![entry.open, entry.volume, exit.open, exit.volume].every(positive)) {
        row.status = 'missing';
        return;
      }
      const paid = entry.open + simulatedCost('buy', entry.open);
      const received = exit.open - simulatedCost('sell', exit.open);
      const netBps = (received - paid) * 10000 / paid;
      Object.assign(row, {status: 'scored', exitDay: exit.date, netBps});
      return;
    }
  }
  // 감시 목록에서 사라진 종목도 분모 밖으로 조용히 버리지 않는다.
  if (age(row.day, today) >= MAX_WAIT_DAYS) row.status = 'missing';
}

export function updateForward(items, {today, series = new Map(), sessions = [], rows = []}) {
  const entries = storedEntries(items, today);
  const pending = [...entries.values()].filter(r => r.status === 'pending' && r.day < today);
  if (pending.length) {
    const past = completedBars(series, today, sessions);
    for (const entry of pending) score(entry, past, today);
  }
  for (const row of rows) {
    if (!symbolOK(row?.symbol) || row.reference !== false || row.modelAction !== 'buy' ||
        !['buy','hold'].includes(row.action)) continue;
    const item = {day: today, symbol: row.symbol, group: row.action === 'buy' ? 'passed' : 'deferred', status: 'pending'};
    if (item.group === 'passed' && row.checks?.some(c => c.key === 'cost' && c.state === 'warn'))
      item.costWatch = true;
    if (!entries.has(keyOf(item))) entries.set(keyOf(item), item);
  }
  return [...entries.values()];
}

// 같은 날의 초안마다 같은 가중치를 두고, 보류한 몫만 수익률 0%인 현금으로 남겨 대조한다.
// 한 종목이라도 미완료이거나 종료일이 다르면 그 날짜 전체를 빼며 날짜마다 가중치는 같다.
function effectOfReview(data) {
  const grouped = new Map();
  for (const entry of data) {
    if (!grouped.has(entry.day)) grouped.set(entry.day, []);
    grouped.get(entry.day).push(entry);
  }
  let days = 0, changedDays = 0, improvedDays = 0, worseDays = 0;
  let raw = 0, reviewed = 0, gap = 0;
  for (const rows of grouped.values()) {
    if (rows.some(r => r.status !== 'scored' || r.exitDay !== rows[0].exitDay)) continue;
    const held = rows.filter(r => r.group === 'deferred');
    const average = held.reduce((sum, r) => sum + r.netBps, 0) / rows.length;
    // 이전 계산식으로 저장한 값도 포함한다. ±5원이 정확히 상쇄된 날의 부동소수점 잔차는 개선·악화에서 제외한다.
    const skipped = Math.abs(average) <= 1e-9 ? 0 : average;
    const kept = rows.reduce((sum, r) => sum + (r.group === 'passed' ? r.netBps : 0), 0) / rows.length;
    raw += kept + skipped;
    reviewed += kept;
    gap -= skipped;
    days++;
    if (held.length) changedDays++;
    if (skipped < 0) improvedDays++;
    if (skipped > 0) worseDays++;
  }
  const mean = sum => days ? Math.round(sum / days) || 0 : null;
  return {days, changedDays, improvedDays, worseDays, excludedDays: grouped.size - days,
    rawMeanBps: mean(raw), reviewedMeanBps: mean(reviewed), gapBps: mean(gap)};
}

export function forwardSummary(items, today) {
  const data = [...storedEntries(items, today).values()];
  const dates = data.map(d => d.day).sort();
  const groups = {};
  for (const name of ['all', 'passed', 'deferred', 'costWatch']) {
    const evaluated = data.filter(d => d.status === 'scored' &&
      (name === 'all' || d.group === name || (name === 'costWatch' && d.costWatch)));
    const values = evaluated.map(d => d.netBps);
    groups[name] = {
      samples: values.length, days: new Set(evaluated.map(d => d.day)).size,
      meanBps: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null,
      positive: values.filter(v => v > 0).length,
      worstBps: values.length ? Math.round(Math.min(...values)) : null
    };
  }
  return {
    since: dates[0] ?? null, through: dates.at(-1) ?? null,
    pending: data.filter(d => d.status === 'pending').length,
    missing: data.filter(d => d.status === 'missing').length,
    costBps: ROUND_TRIP_BPS, groups, effect: effectOfReview(data)
  };
}
