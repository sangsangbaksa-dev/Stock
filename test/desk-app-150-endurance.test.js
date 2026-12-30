// 실제 엔진에 합성 시세·판단만 주입한다. 실서버, 인증, 네트워크, 주문 경로는 쓰지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEngine} from '../desk-app/lib/engine.js';
import {judgementView} from '../desk-app/web/circuit.js';
import {flatMinutes} from './fixtures/desk-app-signals.js';

const day = '2026-12-29', slot = 15 * 60000;
const stocks = Array.from({length:150}, (_, i) => ({
  symbol:String(710000+i), name:'합성'+i, market:i % 2 ? 'KOSDAQ' : 'KOSPI'
}));
const symbols = stocks.map(r => r.symbol);
const [pending, held] = symbols.slice(-2); // 거래대금이 가장 낮은 두 종목
const dates = [];
for (let t = Date.parse(day); dates.length < 62; t -= 86400000) {
  const d = new Date(t);
  if (![0,6].includes(d.getUTCDay()) && d.toISOString().slice(0,10) !== '2026-12-25')
    dates.unshift(d.toISOString().slice(0,10));
}
const bars = new Map(symbols.map((symbol, i) => [symbol, dates.map((date, j) => {
  const close = 10000+j*10;
  return {date, open:close, close, low:close, high:close, volume:100000*(150-i)};
})]));

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(),'desk-150-'));
  let time = Date.parse(day+'T09:00:00+09:00');
  const clock = () => new Date(time);
  const flags = {bad:new Set(), offline:false, brokenAI:false};
  const counts = {quotes:0, drafts:0, blocked:0, stream:[], contexts:[]};
  const subscribed = Promise.withResolvers();
  function update(list) {
    counts.stream.push([...list]);
    if (list.length === 40) subscribed.resolve();
  }
  const forbidden = () => { counts.blocked++; throw Error('시험 범위 밖의 요청'); };
  const kis = {
    account:{cano:'00000000', product:'01'}, request:forbidden,
    isTradingDay:async () => true, buyable:async () => ({amountKrw:9000000}),
    realizedPnl:async () => ({realizedKrw:0, feeTaxKrw:0}),
    orders:async () => [{day, symbol:pending, side:'buy', orderNo:'12345', shares:1,
      remaining:1, filled:0, status:'open', price:10000}],
    balance:async () => ({
      at:clock().toISOString(), depositKrw:9989390, d2DepositKrw:9989390,
      totalAssetKrw:10000000, prevTotalAssetKrw:10000000, stockValueKrw:10610,
      purchaseKrw:10610, evalPnlKrw:0,
      holdings:[{symbol:held, shares:1, sellable:1, price:10610, avgPrice:10610, value:10610}]
    }),
    quote:async symbol => {
      counts.quotes++;
      if (flags.beforeQuote) await flags.beforeQuote(symbol);
      if (flags.offline || flags.bad.has(symbol)) throw Error('합성 시세 누락');
      const latest = bars.get(symbol).at(-1);
      return {...latest, symbol, at:clock().toISOString(), sector:'합성업종', price:latest.close,
        change:10, changeRate:0.09, halted:false, vi:false};
    },
    dailyBars:async symbol => bars.get(symbol),
    minuteBars:flatMinutes, headlines:async () => [],
    stream(list) { update(list); return {update, close(){}}; }
  };
  const engine = await createEngine({
    root, folder:join(root,'kr'), demo:true, clock, monotonic:() => time,
    kis, universe:async () => stocks, nasdaqChange:async () => 0,
    derivativeRisk:async () => flags.beforeRisk ? flags.beforeRisk() : {},
    approvals:{revoke(){}, options:forbidden, verify:forbidden},
    astra:async (rows, {signal, context}) => {
      counts.drafts++;
      counts.contexts.push(context);
      if (flags.beforeDraft) await flags.beforeDraft(signal);
      if (flags.brokenAI) throw Error('합성 판단 실패');
      return rows.map(() => ({action:'hold', reason:'합성 관망'}));
    }
  });
  t.after(async () => {
    await engine.close();
    await rm(root, {recursive:true, force:true, maxRetries:10});
    assert.equal(counts.blocked, 0);
  });
  return {engine, flags, counts, subscribed:subscribed.promise,
    run:engine.action, snapshot:engine.snapshot, advance:ms => { time += ms; }};
}

function verify(s, expected = 150) {
  assert.equal(s.watchCount, 150);
  assert.equal(s.watch.length, 150);
  assert.equal(s.analysis.requested, 150);
  assert.equal(s.analysis.refreshed, expected);
  assert.equal(s.circuit.state, 'ok', s.analysis.error);
  const list = s.circuit.rows.map(row => row.symbol);
  assert.equal(list.length, 40);
  assert.equal(new Set(list).size, 40);
  assert.ok(list.includes(held) && list.includes(pending));
  assert.equal(s.analysis.judged, list.length);
  const presented = judgementView(s, 'online').list.filter(r => r.judgement);
  assert.deepEqual(new Set(presented.map(r => r.symbol)), new Set(list));
  assert.equal(s.daily.active, false);
  assert.equal(s.daily.ready, false);
  assert.equal(s.batch, null);
  assert.deepEqual(s.proposals, []);
  return list;
}

test('합성 150종목 · 15분 정기 회차의 판단 상한과 고정 우선순위를 지키며 전체 목록을 순환한다', async t => {
  const {run, engine, snapshot, advance, counts} = await setup(t);
  await run('auto', {prepare:true, paper:false, intervalMin:15});
  const seen = new Set();
  // 긴 내구 시험에서는 09:00부터 19:45까지 장 전환 구간을 모두 지난다.
  const rounds = process.env.STOCK_DESK_TEST_FULL_DAY === '1' ? 44 : 13;
  for (let i = 0; i < rounds; i++) {
    await engine.tick();
    const s = snapshot(), list = verify(s);
    assert.ok(symbols.slice(0,20).every(symbol => list.includes(symbol)));
    list.forEach(symbol => seen.add(symbol));
    assert.ok(s.judgements.length <= 200 && s.events.length <= 100);
    assert.equal(counts.drafts, i+1);
    advance(slot);
  }
  assert.equal(seen.size, 150);
});

test('합성 150종목 · 시세가 일부 누락되면 직전 가격으로 판단하지 않고 새 회차에서 복구한다', async t => {
  const {run, snapshot, flags, advance} = await setup(t);
  await run('analyze');
  const initial = verify(snapshot());
  flags.bad = new Set(symbols.slice(0,12));
  advance(1000);
  await run('analyze');
  const next = verify(snapshot(), 138);
  assert.ok(next.every(symbol => !flags.bad.has(symbol)));
  flags.bad.clear();
  advance(1000);
  await run('analyze');
  assert.deepEqual(verify(snapshot()), initial);
});

test('합성 150종목 · 전체 시세 단절과 판단 실패 시 이전 회차를 숨기고 정상 재조회 후 복구한다', async t => {
  const {run, snapshot, flags, counts, advance} = await setup(t);
  await run('analyze');
  verify(snapshot());
  for (const fault of ['offline','brokenAI']) {
    advance(slot);
    flags[fault] = true;
    const before = counts.drafts;
    await assert.rejects(run('analyze'), {code:'astra'});
    const s = snapshot();
    assert.equal(counts.drafts, before + (fault === 'brokenAI' ? 1 : 0));
    assert.equal(s.circuit.state, 'error');
    assert.deepEqual(s.circuit.rows, []);
    assert.ok(judgementView(s, 'online').list.every(r => !r.judgement));
    assert.equal(s.batch, null);
    assert.deepEqual(s.proposals, []);
    flags[fault] = false;
    await run('analyze');
    verify(snapshot());
  }
});

test('합성 150종목 · 여럿이 동시에 갱신해도 정기 판단은 한 번이고 5분 넘은 모델 응답은 폐기한다', async t => {
  const {engine, run, snapshot, advance, flags, counts} = await setup(t);
  await run('auto', {prepare:true, paper:false, intervalMin:15});
  await Promise.all(Array.from({length:12}, () => engine.tick()));
  verify(snapshot());
  assert.equal(counts.drafts, 1);
  advance(slot);
  flags.beforeDraft = () => advance(300001);
  await engine.tick();
  const late = snapshot();
  assert.equal(late.circuit.state, 'error');
  assert.equal(late.batch, null);
  assert.ok(judgementView(late, 'online').list.every(r => !r.judgement));
  assert.equal(counts.drafts, 2);
  flags.beforeDraft = null;
  advance(slot-300001);
  await engine.tick();
  verify(snapshot());
  assert.equal(counts.drafts, 3);
});

test('합성 150종목 · 파생시장 자료 오류 후 지난 회차의 지표를 다음 판단에 재사용하지 않는다', async t => {
  const {run, snapshot, flags, counts, advance} = await setup(t);
  const indicators = {futureChangeBps:-145, basisBps:-8, callIvBps:2380, putIvBps:2730};
  advance(slot);
  flags.beforeRisk = () => ({...indicators});
  await run('analyze');
  verify(snapshot());
  advance(slot);
  flags.beforeRisk = () => { throw Error('합성 파생시장 지연'); };
  await run('analyze');
  verify(snapshot());
  assert.deepEqual(counts.contexts, [indicators, {}]);
});

for (const phase of ['시세 75번째', '파생시장 조회', 'AI 응답']) test('합성 150종목 · '+phase+' 대기 중 긴급 정지는 늦은 결과를 폐기한다', async t => {
  const {run, snapshot, flags, counts} = await setup(t);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const wait = () => { entered.resolve(); return release.promise; };
  if (phase === 'AI 응답') flags.beforeDraft = wait;
  else if (phase === '파생시장 조회') flags.beforeRisk = wait;
  else flags.beforeQuote = symbol => symbol === symbols[74] ? wait() : null;
  const running = run('analyze');
  await entered.promise;
  try {
    assert.equal(snapshot().circuit.state, 'running');
    await assert.rejects(run('analyze'), {code:'busy'});
    await run('stop', {reason:'합성 긴급 정지'});
  } finally { release.resolve(); }
  await assert.rejects(running, {code:'astra'});
  const s = snapshot();
  assert.equal(s.stop.active, true);
  assert.deepEqual(s.circuit.rows, []);
  assert.equal(s.batch, null);
  assert.deepEqual(s.proposals, []);
  assert.equal(counts.quotes, phase === '시세 75번째' ? 75 : 150);
  assert.equal(counts.drafts, phase === 'AI 응답' ? 1 : 0);
});

test('합성 150종목 · 실시간 구독은 회차 안에서 안정적이고 항상 40개 이하를 유지한다', async t => {
  t.mock.timers.enable({apis:['setInterval']});
  const {engine, run, snapshot, counts, advance, subscribed, flags} = await setup(t);
  await engine.start();
  await subscribed;
  for (let i = 0; i < 3; i++) {
    await run('analyze');
    const list = verify(snapshot());
    assert.deepEqual(counts.stream.at(-1), list);
    const before = counts.stream.length;
    advance(30000);
    await run('sync');
    assert.equal(counts.stream.length, before);
    advance(slot-30000);
  }
  assert.ok(counts.stream.length >= 3);
  // 보유 종목의 시세가 끊겨도 구독은 유지하되, 오래된 가격으로 40석을 채우지 않는다.
  flags.bad.add(held);
  await run('analyze');
  const gap = snapshot();
  assert.equal(gap.analysis.refreshed, 149);
  assert.equal(gap.circuit.rows.length, 39);
  assert.ok(gap.circuit.rows.every(row => row.symbol !== held));
  assert.equal(judgementView(gap, 'online').list.find(row => row.symbol === held).judgement, null);
  flags.bad.clear();
  advance(1000);
  await run('analyze');
  verify(snapshot());
  for (const list of counts.stream) {
    assert.ok(list.length <= 40);
    assert.equal(new Set(list).size, list.length);
    assert.ok(list.includes(held) && list.includes(pending));
  }
});
