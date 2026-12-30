// 단타 선택과 당일 승인 수명 검증. 패스키 응답·증권사·시계·판단 모두 가상이며 서버를 열지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEngine} from '../desk-app/lib/engine.js';
import {createFakeKis, fakeStocks} from '../desk-app/lib/kis-fake.js';
import {approvals} from '../lib/stock-desk-auth.js';
import {flatMinutes, risingBars} from './fixtures/desk-app-signals.js';

const today = '2026-12-29', tomorrow = '2026-12-30';
const symbol = '000660', index = fakeStocks.findIndex(s => s.symbol === symbol);
const response = {id:'synthetic-key'};
const at = (day, time) => Date.parse(day + 'T' + time + ':00+09:00');

async function setup(t, night = false) {
  const root = await mkdtemp(join(tmpdir(), 'desk-intraday-grant-'));
  let now = at(today, night ? '21:00' : '10:00');
  const clock = () => new Date(now);
  const fake = createFakeKis({clock, fillMs:0});
  const flags = {watcher:true, reads:0, verified:0, inputs:[], target:index};
  const kis = {
    ...fake, dailyBars:risingBars(fake.dailyBars), minuteBars:flatMinutes,
    async orders(query) {
      const rows = await fake.orders(query);
      flags.reads++;
      return flags.alterOrders ? flags.alterOrders(rows) : rows;
    },
    async quote(code) {
      const q = await fake.quote(code);
      return {...q, price:flags.prices?.[code]??fakeStocks.find(s => s.symbol === code).base, change:0, changeRate:0};
    }
  };
  const options = async () => ({challenge:'synthetic-challenge'});
  const adapter = {
    generateRegistrationOptions:options, generateAuthenticationOptions:options,
    verifyRegistrationResponse:async () => ({verified:true, registrationInfo:{
      credential:{id:response.id, publicKey:Buffer.from('demo'), counter:0}}}),
    async verifyAuthenticationResponse({credential}) {
      flags.verified++;
      return {verified:true, authenticationInfo:{newCounter:credential.counter+1}};
    }
  };
  const engine = await createEngine({
    root, folder:join(root, 'kr'), demo:true, clock, kis, universe:fake.universe,
    approvals:approvals(adapter, () => now), watcherConnected:() => flags.watcher,
    monotonic:() => now, waitGap:async ms => { now += ms; }, nasdaqChange:async () => 0,
    astra:async (rows,{onBudget}) => {
      flags.inputs.push(rows[flags.target]);
      if(flags.budget)onBudget(flags.budget);
      if(flags.budget==='exhausted')throw Error('테스트 한도 소진');
      // 모델이 같은 날 반대 방향을 계속 제안해도 최종 위험 검사를 거쳐야 한다.
      return rows.map((r, i) => ({
        action:flags.observe || i !== flags.target ? 'hold' : r.held ? 'sell' : r.eligible ? 'buy' : 'hold',
        reason:'가상 단타 판단'
      }));
    }
  });
  t.after(async () => {
    await engine.close();
    await rm(root, {recursive:true, force:true, maxRetries:8});
  });
  const run = engine.action, snap = engine.snapshot;
  const authorize = async (payload = {}) => {
    const {id} = await run('daily.options', payload);
    await run('daily.verify', {id, response});
    return snap().daily;
  };
  const step = async (time, day = today) => {
    now = at(day, time);
    await engine.tick();
    return snap();
  };
  const send = async side => {
    const s = snap();
    assert.equal(s.daily.ready, true, JSON.stringify(s.events.slice(0,3)));
    assert.equal(s.batch.items.length, 1);
    const [item] = s.batch.items;
    assert.equal(item.symbol, symbol);
    assert.equal(item.side, side);
    const before = fake.posts;
    const result = await engine.autoApproveBatch({batch:s.batch});
    assert.equal(result.accepted.length, 1, JSON.stringify(result));
    assert.equal(fake.posts, before+1);
    await run('sync');
    const filled = (await fake.orders()).find(o => o.orderNo === result.accepted[0].orderNo);
    assert.equal(filled.status, 'filled');
    assert.equal(filled.filled, item.shares);
    return item.shares;
  };
  await run('refresh');
  await run('enroll.options');
  await run('enroll.verify', {response});
  await run('auto', {paper:false, prepare:true, intervalMin:15});
  return {run, snap, engine, authorize, step, send, fake, flags};
}

for(const [level,until] of [['low','10:30'],['exhausted','11:00']])
  test('사용량 절약 중 기존 주문서 재사용 없이 계좌 확인 유지 · '+level,async t=>{
    const c=await setup(t);
    await c.authorize({intraday:true});
    c.flags.budget=level;
    await c.step('10:00');
    c.flags.budget=null;
    const before=c.flags.reads;
    const paused=await c.step('10:15');
    assert.equal(c.flags.inputs.length,1);
    assert.ok(c.flags.reads>before);
    assert.equal(paused.batch,null);
    assert.equal(paused.daily.ready,false);
    await c.step(until);
    assert.equal(c.flags.inputs.length,2);
    assert.equal(c.fake.posts,0);
  });

function locked(s) {
  assert.equal(s.daily.ready, false);
  assert.equal(s.batch, null);
  assert.ok(!s.proposals.some(p => p.symbol === symbol && p.status === 'ready'));
  assert.equal(s.circuit.rows.find(r => r.symbol === symbol)?.action, 'hold');
}

test('단타 권한을 명시하지 않은 구형 요청에서는 같은 날 매도가 잠긴다', async t => {
  const c = await setup(t);
  const grant = await c.authorize();
  assert.equal(grant.active, true);
  assert.notEqual(grant.intraday, true);
  await c.step('10:00');
  await c.send('buy');
  locked(await c.step('10:15'));
  assert.equal(c.flags.inputs.at(-1).sameDayLocked, true);
  assert.equal(c.fake.posts, 1);
});

test('단타 명시 승인 후 매수 30분 만에 고점 매도 가능 · 후속 재매수 금지',async t=>{
  const c=await setup(t);
  assert.equal(c.snap().daily.intradayDefault,true);
  await c.authorize({intraday:true});
  await c.step('10:00');
  const shares=await c.send('buy');
  c.flags.observe=true;
  c.flags.prices={[symbol]:200000};
  await c.step('10:15');
  assert.equal(c.flags.inputs.at(-1).holdingStage,0);
  c.flags.prices[symbol]=192000;
  const s=await c.step('10:30');
  assert.equal(s.circuit.rows.find(r=>r.symbol===symbol)?.peakExit,'익절 검토');
  assert.equal(await c.send('sell'),shares);
  c.flags.observe=false;
  locked(await c.step('10:45'));
  assert.equal(c.fake.posts,2);
});

test('단타 선택은 불리언만 받으며 확인 단계에서 기본 승인을 단타로 바꿀 수 없다', async t => {
  const c = await setup(t);
  for (const intraday of [1, 'true', null, {}])
    await assert.rejects(c.run('daily.options', {intraday}), {code:'input'});
  const {id} = await c.run('daily.options', {intraday:false});
  await c.run('daily.verify', {id, response, intraday:true});
  assert.equal(c.snap().daily.active, true);
  assert.notEqual(c.snap().daily.intraday, true);
  assert.equal(c.flags.verified, 1);
  assert.equal(c.fake.posts, 0);
});

test('기존 보유분이 섞인 종목의 단타 매도 제안은 당일 순매수 체결 수량까지만 허용한다', async t => {
  const c = await setup(t);
  const prior = fakeStocks[0].symbol;
  const holding = (await c.fake.balance()).holdings.find(h => h.symbol === prior);
  assert.ok(holding.sellable > 2);
  c.flags.target = 0;
  const trade = {day:today, symbol:prior, price:holding.price, status:'filled', remaining:0};
  c.flags.alterOrders = () => [
    {...trade, orderNo:'0000000081', side:'buy', shares:3, filled:3},
    {...trade, orderNo:'0000000082', side:'sell', shares:1, filled:1}
  ];
  await c.authorize({intraday:true});
  const s = await c.step('10:00');
  const proposal = s.proposals.find(p => p.symbol === prior);
  assert.equal(proposal?.side, 'sell');
  assert.equal(proposal.shares, 2);
  assert.equal(s.batch?.items[0]?.shares, 2);
  assert.equal(c.fake.posts, 0);
});

test('명시한 당일 단타 승인만 매수 체결분의 매도를 허용하며 재매수는 차단한다', async t => {
  const c = await setup(t);
  const grant = await c.authorize({intraday:true});
  assert.equal(grant.intraday, true);
  await c.step('10:00');
  const bought = await c.send('buy');
  const sell = await c.step('10:15');
  assert.equal(c.flags.inputs.at(-1).sameDayLocked, false);
  assert.equal(sell.circuit.rows.find(r => r.symbol === symbol).action, 'sell');
  assert.equal(await c.send('sell'), bought);
  locked(await c.step('10:30'));
  assert.equal(c.flags.inputs.at(-1).sameDayLocked, true);
  assert.equal(c.fake.posts, 2);
  assert.equal(c.flags.verified, 1);
});

test('매도 대기 중 승인 취소 시 기존 목록과 당일 매도 권한을 모두 폐기한다', async t => {
  const c = await setup(t);
  await c.authorize({intraday:true});
  await c.step('10:00');
  await c.send('buy');
  const {batch} = await c.step('10:15');
  assert.equal(batch?.items[0]?.side, 'sell');
  await c.run('daily.cancel');
  assert.equal(c.snap().daily.active, false);
  assert.notEqual(c.snap().daily.intraday, true);
  await assert.rejects(c.engine.autoApproveBatch({batch}));
  await c.authorize();
  await assert.rejects(c.engine.autoApproveBatch({batch}));
  locked(await c.step('10:30'));
  assert.equal(c.fake.posts, 1);
});

test('매도 직전 계좌 재조회 도중 취소한 단타 승인은 같은 조건으로 재승인해도 되살아나지 않는다', async t => {
  const c = await setup(t);
  await c.authorize({intraday:true});
  await c.step('10:00');
  await c.send('buy');
  const {batch} = await c.step('10:15');
  assert.equal(batch?.items[0]?.side, 'sell');
  c.flags.alterOrders = async rows => {
    c.flags.alterOrders = null;
    await c.run('daily.cancel');
    return rows;
  };
  const result = await c.engine.autoApproveBatch({batch});
  assert.equal(result.stopped, true);
  assert.deepEqual(result.accepted, []);
  assert.equal(c.snap().daily.active, false);
  await c.authorize({intraday:true});
  assert.equal(c.snap().batch, null);
  await assert.rejects(c.engine.autoApproveBatch({batch}));
  assert.equal(c.fake.posts, 1);
  const fresh = await c.step('10:30');
  assert.equal(fresh.daily.ready, true);
  assert.notEqual(fresh.batch.items[0].id, batch.items[0].id);
});

for (const [name, alter] of [
  ['누락', () => []],
  ['중복', rows => rows.concat(rows)],
  ['미확정', rows => rows.map(o => ({...o, status:'unconfirmed'}))]
]) test('매도 직전 증권사 원장 ' + name + ' 시 앱 원장만으로 매도하거나 재시도하지 않는다', async t => {
  const c = await setup(t);
  await c.authorize({intraday:true});
  await c.step('10:00');
  await c.send('buy');
  const {batch} = await c.step('10:15');
  assert.equal(batch?.items[0]?.side, 'sell');
  const previous = c.flags.reads;
  c.flags.alterOrders = alter;
  const result = await c.engine.autoApproveBatch({batch});
  assert.ok(c.flags.reads > previous);
  assert.equal(result.stopped, true);
  assert.deepEqual(result.accepted, []);
  c.flags.alterOrders = null;
  await c.run('sync');
  await assert.rejects(c.engine.autoApproveBatch({batch}));
  assert.equal(c.fake.posts, 1);
});

for (const choice of [true,false]) test('다음 날 예약과 아침 활성화는 선택한 단타 설정을 유지한다 · ' + choice, async t => {
  const c = await setup(t, true);
  const grant = await c.authorize(choice ? {day:tomorrow, intraday:true} : {day:tomorrow});
  assert.equal(grant.active, false);
  assert.equal(grant.next.reserved, true);
  assert.equal(grant.next.intraday === true, choice);
  const early = await c.step('07:29', tomorrow);
  assert.equal(early.daily.active, false);
  assert.equal(early.daily.next.intraday === true, choice);
  const morning = await c.step('07:30', tomorrow);
  assert.equal(morning.daily.active, true);
  assert.equal(morning.daily.intraday === true, choice);
  assert.equal(c.flags.verified, 1);
  assert.equal(c.fake.posts, 0);
  await c.step('09:00', tomorrow);
  const bought = await c.send('buy');
  const after = await c.step('09:15', tomorrow);
  if (choice) assert.equal(await c.send('sell'), bought);
  else locked(after);
  const end = await c.step('20:00', tomorrow);
  assert.equal(end.daily.active, false);
  assert.notEqual(end.daily.intraday, true);
  assert.equal(c.fake.posts, choice ? 2 : 1);
  assert.equal(c.flags.verified, 1);
});
