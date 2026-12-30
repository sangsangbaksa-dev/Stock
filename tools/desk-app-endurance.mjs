// 격리된 Stock Desk 엔진을 가상 하루 동안 가동한다. 체결·계좌·판단·시계는 모두 가짜다.
// node tools/desk-app-endurance.mjs [--minutes=140] [--large]  (분을 생략하면 시각을 바로 전진)
import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, rmdir, rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {createFakeKis, fakeStocks} from '../desk-app/lib/kis-fake.js';
import {createEngine} from '../desk-app/lib/engine.js';

const args = process.argv.slice(2);
const large = args.includes('--large'), durationArg = args.find(a => /^--minutes=\d+$/.test(a));
if (args.length !== Number(large) + Number(!!durationArg)) throw Error('사용법: [--minutes=140] [--large]');
const minutes = durationArg ? Number(durationArg.split('=')[1]) : 0;
if (durationArg && (minutes < 10 || minutes > 360)) throw Error('10~360분을 지정하세요.');
const base = Date.parse('2026-12-29T07:30:00+09:00'), duration = 755 * 60_000;
let elapsed = 0, updates = 0, errors = 0, calls = 0, snapshots = 0, orderAttempts = 0;
const clock = () => new Date(base + elapsed);
const minute = () => 450 + Math.floor(elapsed / 60000);
const between = (from, to) => minute() >= from && minute() < to;
const time = () => new Date(+clock() + 32400000).toISOString().slice(11, 19);
const root = await mkdtemp(join(tmpdir(), 'desk-endurance-'));
const fake = createFakeKis({clock});
// 12종목의 가상 가격을 복제한 부하 시험이다. 새로운 시장 표본이나 투자 성과로 사용하지 않는다.
const symbols = [...fakeStocks];
if (large) while (symbols.length < 100) {
  const i = symbols.length;
  symbols.push({symbol:String(800000+i), name:'가상종목'+i, market:'KOSPI'});
}
const original = new Map(symbols.map(({symbol},i)=>[symbol, fakeStocks[i%fakeStocks.length].symbol]));
const barsCache = new Map();
const width = Math.min(40,symbols.length);
let maxBytes = 0, gapRows = 0, dailyReads = 0;
const states = new Set(), rounds = new Set(), requests = [], faults = new Set();
const diagnoses = new Set(), resolved = new Set();
let peakSells = 0;
let stream, quiet = false, disconnected = false, peak = 0, deferred = 0, warned = 0, invalidTicks = 0, checkedBuys = 0;
const kis = {
  ...fake,
  async request() { orderAttempts++; throw Error('가상 주문도 전송하지 않는 시험입니다.'); },
  async quote(symbol) {
    const response = {...await fake.quote(original.get(symbol)), symbol};
    if (between(660,661) && stream?.symbols.includes(symbol)) {
      faults.add('halt');
      stream.onTick({symbol, halted:true});
    }
    return response;
  },
  async dailyBars(symbol,n) {
    const source = original.get(symbol);
    if (n === 62) dailyReads++;
    if (!large) return fake.dailyBars(source,n);
    const key = source + '/' + n;
    if (!barsCache.has(key)) barsCache.set(key,await fake.dailyBars(source,n));
    const rows = barsCache.get(key).map(b=>({...b}));
    if (n === 62 && between(765,766) && source === '207940') rows.splice(-3,1);
    return rows;
  },
  minuteBars(symbol,...params) { return fake.minuteBars(original.get(symbol),...params); },
  buyable(symbol,price) { return fake.buyable(original.get(symbol),price); },
  stream(symbols, handlers) {
    assert.ok(!stream, '중복 시세 연결');
    stream = {...handlers, symbols};
    handlers.onStatus('open');
    return {
      update(list) { stream.symbols = list; },
      renew() {
        requests.push(time());
        if (between(500, 503)) { quiet = false; return true; }
        if (between(580, 590)) return false;
        assert.fail('지정한 장애 구간 밖에서 재구독');
      },
      close() { stream = null; }
    };
  },
  async headlines(symbol) {
    if (!between(810, 815)) return [];
    faults.add('risk');
    return [{iscd1: symbol, data_dt: '20261229', data_tm: '132900', hts_pbnt_titl_cntt: '가상 거래정지 공시'}];
  }
};
const engine = await createEngine({
  root, folder: join(root, 'kr'), demo: true, clock, kis, universe: async()=>symbols,
  nasdaqChange: async () => 0, emit: () => { updates++; },
  astra: async rows => {
    calls++;
    assert.equal(rows.length,width);
    assert.ok(rows[0].held);
    if (between(705, 710)) { errors++; throw Error('가상 모델 응답 중단'); }
    return rows.map(r => ({action: r.eligible ? 'buy' : 'hold', reason: '가상 검토'}));
  }
});

function feed() {
  if (!stream) return;
  if (between(500, 503) && !requests.length) quiet = true;
  if (between(580, 590)) quiet = true;
  else if (!between(500, 503)) quiet = false;
  const cut = between(1050, 1054);
  if (disconnected !== cut) {
    disconnected = cut;
    stream.onStatus(cut ? 'closed' : 'open');
  }
  if (quiet || cut) {
    // 거래량 0, 구독 밖 종목, 지연 체결, 이미 닫힌 연결이 무수신 시간을 연장하면 안 된다.
    const example = {symbol: stream.symbols[0], price: 1, tradeDay:'2026-12-29',
      tradeTime:time(), volume:100 + elapsed, halted:false};
    if (cut) stream.onTick(example);
    else {
      stream.onTick({...example, volume:0});
      stream.onTick({...example, symbol:'999999'});
      stream.onTick({...example, tradeTime:'07:00:00'});
      invalidTicks += 2;
    }
    invalidTicks++;
    return;
  }
  stream.onTick({symbol: stream.symbols[0], price: 71500, volume: 100 + elapsed,
    at: clock().toISOString(), tradeDay: '2026-12-29', tradeTime: time(), halted: false});
}

function observe() {
  const s = engine.snapshot();
  snapshots++;
  assert.equal(s.mode, 'demo');
  assert.equal(s.watchCount,symbols.length);
  assert.equal(s.watch.length,symbols.length);
  assert.equal(s.daily.active, false);
  assert.equal(s.batch, null);
  assert.equal(orderAttempts, 0);
  assert.equal(fake.posts, 0);
  assert.ok(!s.watch.some(q => q.price === 1), '비정상 체결 가격이 화면에 반영됨');
  assert.ok(s.judgements.length <= 200 && s.events.length <= 100);
  assert.ok(s.paper.cashKrw >= 0 && Number.isSafeInteger(s.paper.equityKrw));
  assert.equal(s.paper.unavailable,false);
  if (between(735,750)) assert.match(s.paper.error,/저장/);
  else assert.equal(s.paper.error,null);
  const exitCosts = s.paper.holdings.reduce((sum, h) => {
    const amount = h.price * h.shares;
    return sum + Math.ceil(amount * 3 / 1000) + Math.ceil(amount / 1000);
  }, 0);
  const net = s.paper.equityKrw - exitCosts;
  assert.deepEqual(s.paper.liquidation, {equityKrw:net, exitCostKrw:exitCosts,
    pnlKrw:net - 10000000, returnRate:(net - 10000000) / 10000000});
  assert.ok(s.forward.effect.improvedDays + s.forward.effect.worseDays <= s.forward.effect.changedDays);
  assert.ok(s.forward.effect.changedDays <= s.forward.effect.days);
  assert.equal(s.diagnostics.failed,false);
  assert.equal(s.diagnostics.unavailable,false);
  for(const issue of s.diagnostics.active)diagnoses.add(issue.code);
  if(s.diagnostics.lastResolved)resolved.add(s.diagnostics.lastResolved.code);
  states.add(s.repair.code);
  peak = Math.max(peak, process.memoryUsage().heapUsed);
  if (s.circuit.state === 'error') {
    assert.equal(s.proposals.length, 0);
    assert.equal(s.circuit.rows.length, 0);
    faults.add('model');
  }
  if (s.circuit.state !== 'ok' || rounds.has(s.circuit.at)) return;
  rounds.add(s.circuit.at);
  assert.equal(s.analysis.at, s.circuit.at);
  assert.equal(s.circuit.rows.length,width);
  assert.equal(s.analysis.requested,symbols.length);
  assert.equal(s.analysis.refreshed,symbols.length);
  if(!s.circuit.reference&&!s.circuit.paper){
    const review=s.diagnostics.review;
    assert.equal(review.at,s.circuit.at);
    assert.equal(review.held,s.portfolio.holdings.filter(h=>h.shares>0).length);
    assert.ok(review.checked<=review.held);
    for(const side of ['buy','sell','hold']){
      assert.equal(review[side],s.circuit.rows.filter(r=>r.action===side).length);
    }
    assert.equal(review.peak,s.circuit.rows.filter(r=>r.peakExit).length);
  }
  maxBytes = Math.max(maxBytes,Buffer.byteLength(JSON.stringify(s)));
  if (large && between(765,766)) {
    for (const row of s.circuit.rows.filter(r=>original.get(r.symbol)==='207940')) {
      gapRows++;
      assert.equal(row.trend5,null);
      assert.equal(row.trend20,null);
      assert.notEqual(row.action,'buy');
      assert.ok(!s.proposals.some(p=>p.symbol===row.symbol&&p.side==='buy'));
    }
  }
  for (const p of s.proposals.filter(p => p.side === 'buy')) {
    assert.ok(p.review.breakEven.flatLossKrw > 0);
    assert.deepEqual(p.review.downside.map(item=>item.dropBps),[100,300,500]);
    for (const {price,lossKrw} of p.review.downside) {
      const paid = p.limitPrice * p.shares, value = price * p.shares;
      assert.equal(lossKrw, paid + 2*Math.ceil(paid/1000) - value + Math.ceil(3*value/1000) + Math.ceil(value/1000));
    }
    checkedBuys++;
  }
  for (const row of s.circuit.rows) {
    assert.equal(row.checks.length, 3);
    if(row.peakExit){
      // 관망에서 매도로 바뀌는 유일한 예외를 엔진 계산과 독립적으로 검산한다.
      assert.equal(row.modelAction,'hold');
      assert.equal(row.action,'sell');
      assert.equal(s.circuit.paper,false);
      assert.equal(s.circuit.reference,false);
      assert.ok(s.portfolio.holdings.some(h=>h.symbol===row.symbol&&h.shares>0));
      assert.ok(row.checks.every(c=>c.state!=='hold'));
      assert.equal(row.checks.find(c=>c.key==='risk').detail,row.reason);
      const {peakBps:high,nowBps:now,dropBps:drop}=row.peakMetrics;
      assert.ok([high,now,drop].every(Number.isSafeInteger));
      assert.equal(drop,high-now);
      if(row.peakExit==='익절 검토')assert.ok(high>=500&&now>60&&drop>=250&&drop*100>=high*35);
      else {
        assert.equal(row.peakExit,'손절 검토');
        assert.ok(now<=-300&&drop>=400||high>=500&&now<0);
      }
      peakSells++;
    }else assert.ok(row.action === row.modelAction || row.action === 'hold');
    if (row.modelAction === 'buy' && row.action === 'hold') deferred++;
    if (row.action === 'buy') assert.ok(row.checks.every(c => ['pass', 'warn'].includes(c.state)));
    if (row.checks.some(c => c.key !== 'cost' && c.state === 'warn')) warned++;
  }
  // 위험 제목은 Astra 입력과 화면 주의로 남고 매수 여부를 대신 정하지 않는다.
  if (between(810, 815)) assert.ok(s.circuit.rows.every(r => r.action !== 'buy' || r.checks.some(c => c.key === 'risk' && c.state === 'warn')));
  if (between(660,661)) assert.ok(s.circuit.rows.every(r => r.action !== 'buy'));
}

const begin = performance.now();
try {
  await engine.action('auto', {paper: true, prepare: true, intervalMin: 15});
  await engine.start();
  await engine.action('refresh');
  const file = join(root,'paper.json'), saved = join(root,'paper.saved');
  let progress = 0, prior;
  // 가상 10초 단위. 실제 장시간 실행에서는 엔진의 1초 타이머도 그대로 동작한다.
  for (let step = 0; step <= duration; step += 10000) {
    const wait = minutes * 60000 * step / duration - (performance.now() - begin);
    if (wait > 0) await pause(wait);
    elapsed = step;
    if (time() === '12:14:50') {
      // 사용자가 지정할 수 없는 시험용 임시 폴더에만 쓰기 실패를 주입한다.
      prior = engine.snapshot().paper;
      await rename(file,saved);
      await mkdir(file);
    }
    feed();
    await engine.tick();
    if (time() === '12:15:00') {
      const {error,...after} = engine.snapshot().paper;
      assert.match(error,/저장/);
      assert.deepEqual(after.fills,prior.fills);
      assert.deepEqual(after.equity,prior.equity);
      assert.equal(after.cashKrw,prior.cashKrw);
      await rmdir(file);
      await rename(saved,file);
      faults.add('paper');
    }
    if (time() === '10:02:00') {
      const report = await engine.action('research', {symbol:'005930'});
      assert.equal(report.portfolioStudy.status, 'ok');
      assert.equal(report.portfolioStudy.sessions, 252);
      assert.equal(report.portfolioStudy.synthetic, true);
    }
    if (elapsed % 30000 === 0) observe();
    if (minutes && elapsed >= progress) {
      console.log(JSON.stringify({time: time(), rounds: rounds.size, renewals: requests.length, snapshots, posts: fake.posts}));
      progress += 60 * 60_000;
    }
  }
  const last = engine.snapshot();
  assert.equal(calls, 51);
  assert.ok(dailyReads >= calls*symbols.length);
  if (large) assert.ok(gapRows > 0);
  assert.equal(rounds.size, 50);
  assert.equal(errors, 1);
  assert.equal(requests.length, 4);
  assert.ok(requests[0].startsWith('08:20:') && requests.slice(1).every(t => t >= '09:40:00' && t < '09:50:00'));
  assert.deepEqual(faults, new Set(['risk','model','halt','paper']));
  assert.ok(checkedBuys>0);
  assert.ok(invalidTicks >= 200);
  assert.equal(last.market.phase, 'closed');
  assert.equal(last.circuit.reference, true);
  assert.equal(last.analysis.error, null);
  for(const code of ['stream','analysis_failed']){
    assert.ok(diagnoses.has(code),'진단 누락 '+code);
    assert.ok(resolved.has(code),'복구 누락 '+code);
  }
  assert.ok(warned > 0);
  for (const code of ['stream', 'receiving', 'exhausted', 'disconnected', 'analysis', 'closed'])
    assert.ok(states.has(code), '관측 누락: ' + code);
  console.log(JSON.stringify({seconds: Math.round((performance.now() - begin) / 1000),
    calls, errors, rounds: rounds.size, deferred, warned, updates, snapshots, invalidTicks, requests, states: [...states],
    faults:[...faults], diagnoses:[...diagnoses], resolved:[...resolved],
    checkedBuys, peakSells, watched:symbols.length, judged:width, dailyReads, gapRows, maxBytes,
    paperFills: last.paper.fills.length, orderAttempts, posts: fake.posts, peakHeapMiB: Math.ceil(peak / 1048576)}));
} finally {
  await engine.close();
  await rm(root, {recursive: true, force: true, maxRetries: 5});
}
