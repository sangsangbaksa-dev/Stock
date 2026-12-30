// 두 가격지수로 종목 선택 영향을 점검하는 보조 실험이다. 거래 상품·주문·계좌와 무관하다.
// node tools/desk-index-study.mjs <index.json>
import {readFile} from 'node:fs/promises';
import {edgeSignal} from '../desk-app/lib/edge-study.js';
import {SIMULATED_COSTS} from '../desk-app/lib/trading-cost.js';

const buy = 1 + SIMULATED_COSTS.buyBps / 10000, sell = 1 - SIMULATED_COSTS.sellBps / 10000;
const pct = ratio => Number((100 * ratio).toFixed(4));
const indices = ['KOSPI','KOSDAQ'];
const price = n => Number.isFinite(n) && n >= 0 && Number.isSafeInteger(Math.round(n * 100)) &&
  Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

function clean(rows) {
  if (!Array.isArray(rows) || !rows.length) throw Error('지수 일봉이 필요합니다.');
  return rows.map((b,i) => {
    if (typeof b?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || !Number.isFinite(Date.parse(b.date)) ||
        new Date(b.date).toISOString().slice(0,10) !== b.date || (i && rows[i-1].date >= b.date) ||
        !price(b.open) || !price(b.close) || !b.close || !Number.isSafeInteger(b.volume) || b.volume <= 0)
      throw Error('지수의 날짜 순서·시가·종가·거래량을 확인하세요.');
    return {date:b.date, open:Math.round(b.open * 100), close:Math.round(b.close * 100), volume:b.volume};
  });
}

// 종가 신호는 직전 거래일까지 계산한다. 종가 평가는 주문 판단이 끝난 뒤에만 수행한다.
function evaluate(rows, start, before) {
  const first = rows.findIndex(b => b.date >= start);
  const end = rows.findLastIndex(b => b.date < before);
  if (first < 200 || first > end) throw Error('검증 전에 200거래일의 지수 일봉이 필요합니다.');
  const rules = Object.fromEntries(['hold40','hold80','monthly','prior','guarded'].map(rule =>
    [rule, {cash:1, units:0, entry:-1, peak:1, worst:0, cost:0, entries:0, sales:0}]));
  const missingOpens = [];
  for (let i = first; i <= end; i++) {
    const {date, open, close} = rows[i];
    if (!open) missingOpens.push(date);
    const previous = rows[i-1];
    const signal = edgeSignal(rows.slice(i-61,i));
    const monthStart = i > first && date.slice(0,7) !== previous.date.slice(0,7);
    const monthly = monthStart ? Math.sign(200 * previous.close -
      rows.slice(i-200,i).reduce((total,b) => total + b.close,0)) : 0;
    for (const [key, book] of Object.entries(rules)) {
      if (book.unavailable) continue;
      const hold = key === 'hold40' || key === 'hold80';
      const enter = !book.units && (hold ? i === first : key === 'monthly' ? monthly > 0 : signal[key]);
      const exit = book.units > 0 && !hold && (key === 'monthly' ? monthly < 0 : i - book.entry >= 5);
      if (!open && (enter || exit)) {
        book.unavailable = date;
        continue;
      }
      if (enter) {
        const debit = book.cash * (key === 'hold40' ? .4 : .8);
        book.cash -= debit;
        book.units = debit / buy / open;
        book.cost += debit - book.units * open;
        book.entry = i;
        book.entries++;
      } else if (exit) {
        book.cash += book.units * open * sell;
        book.cost += book.units * open * (1 - sell);
        book.units = 0;
        book.sales++;
      }
      book.equity = book.cash + book.units * close * sell;
      book.peak = Math.max(book.peak, book.equity);
      book.worst = Math.max(book.worst, 1 - book.equity / book.peak);
    }
  }
  const summary = Object.fromEntries(Object.entries(rules).map(([key,b]) => [key, b.unavailable
    ? {status:'unavailable', date:b.unavailable}
    : {status:'ok', netPct:pct(b.equity - 1), drawdownPct:pct(b.worst), entries:b.entries, sales:b.sales,
      costPct:pct(b.cost + b.units * rows[end].close * (1 - sell))}]));
  return {first:rows[first].date, last:rows[end].date, sessions:end-first+1, missingOpens, rules:summary};
}

export function compareIndices(input, periods = [['2006-01-01','2016-01-01'],['2016-01-01','2026-01-01']]) {
  const tables = indices.map(key => clean(input?.[key]));
  if (tables[0].length !== tables[1].length || tables[0].some((r,i) => r.date !== tables[1][i].date))
    throw Error('두 지수의 거래일이 일치하지 않습니다.');
  return Object.fromEntries(indices.map((key,i) =>
    [key, periods.map(([from, to]) => evaluate(tables[i], from, to))]));
}

if (import.meta.main) {
  const [file, ...other] = process.argv.slice(2);
  if (!file || !/\.json$/i.test(file) || /^(?:[a-z]+:\/{2}|[\\/]{2})/i.test(file) || other.length)
    throw Error('node tools/desk-index-study.mjs <로컬 지수.json>');
  let data;
  try { data = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/,'')); }
  catch { throw Error('지수 JSON을 확인하세요.'); }
  console.log(JSON.stringify(compareIndices(data), null, 2));
}
