// Stock Desk 엔진 시험. 가짜 KIS·가짜 패스키·가짜 Codex 만 쓴다. 네트워크와 비공개 폴더를 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile, writeFile, mkdir, unlink, rename, rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {createEngine} from '../desk-app/lib/engine.js';
import {createFakeKis, fakeStocks} from '../desk-app/lib/kis-fake.js';
import {risingBars, flatMinutes} from './fixtures/desk-app-signals.js';
import {kisError} from '../desk-app/lib/kis.js';
import {LIMITS, cashTarget, cashPlan, alignPrice, orderBlocks, updateLoss, exposure, maxShares} from '../desk-app/lib/risk.js';
import {reviewDecision, volatilityBps, astraReview, buildPrompt, validateAnswer, codexArgs, MODEL} from '../desk-app/lib/astra.js';
import {newPaper, paperStep} from '../desk-app/lib/paper.js';
import {approvals} from '../lib/stock-desk-auth.js';
import {circuitView} from '../desk-app/web/circuit.js';

const base = Object.fromEntries(fakeStocks.map(s => [s.symbol, s.base]));
const at = text => Date.parse(text + '+09:00');
const passkey = {id: 'test-credential'};
const code = expected => error => error.code === expected;

function fakeWebauthn() {
  let n = 0;
  const made = () => ({challenge: 'challenge-' + ++n});
  return {
    generateRegistrationOptions: async () => made(),
    generateAuthenticationOptions: async () => made(),
    verifyRegistrationResponse: async () => ({verified: true,
      registrationInfo: {credential: {id: passkey.id, publicKey: Buffer.from('key'), counter: 0}}}),
    verifyAuthenticationResponse: async ({credential}) => ({verified: true,
      authenticationInfo: {newCounter: credential.counter + 1}})
  };
}

// 000660(SK하이닉스)만 매수, 보유 중인 첫 종목은 sellFirst 일 때 매도.
const fakeAstra = ({buy = [1], sell = []} = {}) => {
  const calls = [];
  const astra = async rows => {
    calls.push(rows);
    return rows.map((r, i) => ({
      action: sell.includes(i) && r.held ? 'sell' : buy.includes(i) && r.eligible ? 'buy' : 'hold',
      reason: '5일 흐름 시험 근거'}));
  };
  astra.calls = calls;
  return astra;
};

async function setup(t, {start = '2026-12-28T10:00:00', scenario, fillMs, patch = () => ({}), astra = fakeAstra(),
  dirs, fake, universe, gapHook, monotonic, enroll = true, otherDesk = false, notify, isCashStock} = {}) {
  const home = dirs ?? await mkdtemp(join(tmpdir(), 'desk-engine-'));
  const root = join(home, 'state'), folder = join(home, 'kr'), desktop = join(home, 'desktop');
  await mkdir(folder, {recursive: true});
  await mkdir(desktop, {recursive: true});
  const time = {now: at(start)};
  const clock = () => new Date(time.now);
  const kis = fake ?? createFakeKis({clock, scenario, fillMs});
  const price = {...base};
  const client = {
    account: kis.account, request: kis.request, dailyBars: risingBars(kis.dailyBars), balance: kis.balance, buyable: kis.buyable,
    minuteBars: flatMinutes, headlines: async () => [],
    orders: kis.orders, realizedPnl: kis.realizedPnl, isTradingDay: kis.isTradingDay,
    quote: async symbol => ({...await kis.quote(symbol), price: price[symbol], change: 0, changeRate: 0}),
  };
  Object.assign(client, patch(client, kis, {root, time, clock}));
  const engine = await createEngine({root, folder, kis: client, nasdaqChange:async()=>0, astra, approvals: approvals(fakeWebauthn()),
    monotonic: monotonic ?? (() => time.now), waitGap: async ms => { time.now += ms; await gapHook?.(); },
    universe: universe ?? kis.universe, clock, desktopDir: desktop, notify, isCashStock,
    otherDesk: otherDesk ? join(home, 'desktop-live.json') : null});
  t.after(async () => {
    await engine.close();
    if (!dirs) await rm(home, {recursive: true, force: true, maxRetries: 10});
  });
  const run = (name, payload) => engine.action(name, payload);
  if (enroll && !engine.snapshot().account.enrolled) {
    await run('enroll.options');
    await run('enroll.verify', {response: passkey});
  }
  return {engine, run, kis, client, time, price, home, root, folder, desktop, astra,
    snap: () => engine.snapshot(), advance: ms => { time.now += ms; }};
}
const orderFor = (snap, side = 'buy') => snap.proposals.find(p => p.side === side);
async function approve(ctx, id) {
  await ctx.run('approve.options', {id});
  return ctx.run('approve.verify', {id, response: passkey});
}
async function propose(ctx, side = 'buy') {
  await ctx.run('refresh');
  await ctx.run('analyze');
  const p = orderFor(ctx.snap(), side);
  assert.ok(p, 'proposal expected: ' + JSON.stringify(ctx.snap().events.slice(0, 3)));
  return p;
}
async function send(ctx) {
  const p = await propose(ctx);
  const {ticket} = await approve(ctx, p.id);
  return {p, ticket, result: await ctx.run('go', {id: p.id, ticket})};
}

// ---- 계산 ----
const holding = (symbol, shares, price, avgPrice = price) =>
  ({symbol, shares, sellable: shares, avgPrice, price, value: shares * price});
const calm = Object.fromEntries(['daily', 'weekly', 'cumulative'].map(k => [k, {limitKrw: 1, lossKrw: 0, stopped: false}]));
const check = over => orderBlocks({side: 'buy', symbol: '000001', shares: 1, price: 100000, sector: 'A',
  balance: {holdings: []}, orders: [], sectorOf: () => 'A', buyable: {amountKrw: 1e7, shares: 100}, loss: calm,
  today: '2026-12-28', ...over});

test('한도는 보유와 외부 미체결 매수를 함께 보고, 모르는 값은 매수를 막는다', () => {
  assert.deepEqual(check({}), []);
  assert.match(check({balance: {holdings: [holding('000001', 10, 95000)]}}).join(), /종목당/);
  // 평가액이 떨어졌어도 원가로 잡는다.
  assert.match(check({balance: {holdings: [holding('000001', 10, 50000, 95000)]}}).join(), /종목당/);
  const external = [{symbol: '000002', side: 'buy', status: 'open', remaining: 25, price: 100000, source: 'external'}];
  assert.match(check({orders: external}).join(), /업종당/);
  const big = Array.from({length: 10}, (_, i) => holding('10000' + i, 1, 1000000));
  assert.match(check({balance: {holdings: big}, sectorOf: s => s === '000001' ? 'A' : s}).join(), /원금/);
  assert.match(check({balance: {holdings: [holding('000009', 1, 1000)]}, sectorOf: () => null}).join(), /업종을 확인하지 못한/);
  assert.match(check({orders: [{...external[0], symbol: '000001', remaining: 1}]}).join(), /미체결/);
  assert.match(check({buyable: null}).join(), /주문 가능 금액/);
  assert.match(check({balance: null}).join(), /확인하지 못했/);
  assert.match(check({loss: {...calm, daily: {lossKrw: null, stopped: false}}}).join(), /일일 손실을 확인/);
  assert.match(check({orders: [{symbol: '000003', side: 'buy', status: 'open', remaining: 1, price: 0}]}).join(), /미체결 주문 금액/);
  assert.match(check({orders: [{symbol: '000001', side: 'buy', day: '2026-12-28', filled: 3, status: 'filled'}]}).join(), /일치하지/);
  const stopped = {...calm, weekly: {lossKrw: 600000, stopped: true}};
  assert.match(check({loss: stopped}).join(), /주간 손실 기준/);
  assert.deepEqual(check({side: 'sell', loss: stopped, balance: {holdings: [holding('000001', 3, 100000)]}}), []);
  assert.match(check({side: 'sell', shares: 4, balance: {holdings: [holding('000001', 3, 100000)]}}).join(), /매도 가능/);
  assert.equal(alignPrice(182090, 'buy'), 182000);
  assert.equal(alignPrice(182010, 'sell'), 182100);
  const held = exposure({holdings: [holding('000002', 1, 2000000)], orders: [], sectorOf: () => 'A'});
  assert.equal(maxShares({symbol: '000001', sector: 'A', price: 100000, held, cashKrw: 1e7}), 4);
});

test('매수만 한 날 증권사 수수료를 화면과 기간별 손실에서 한 번만 반영한다', async t => {
  const net = {realizedKrw: -13760, feeTaxKrw: 13760};
  const ctx = await setup(t, {patch: () => ({realizedPnl: async () => net})});
  await ctx.run('sync');
  assert.equal(ctx.snap().portfolio.realizedTodayKrw, -13760);
  const realized = {daily: net, weekly: net, cumulative: net};
  const balance = {totalAssetKrw: 10000000, prevTotalAssetKrw: 10000000, evalPnlKrw: 0};
  const {view} = updateLoss(null, {day:'2026-12-28', balance, realized});
  for (const period of Object.keys(realized)) assert.equal(view[period].lossKrw, 13760);
});

test('손실 기준: 입금에 가려지지 않고, 걸리면 그 기간 동안 잠긴다', () => {
  const zero = {realizedKrw: 0, feeTaxKrw: 0};
  const realized = {daily: zero, weekly: zero, cumulative: zero};
  const balance = (total, evalPnl = 0, prev = 10000000) => ({totalAssetKrw: total, evalPnlKrw: evalPnl, prevTotalAssetKrw: prev});
  let step = updateLoss(null, {day: '2026-12-28', balance: balance(10000000), realized});
  assert.equal(step.view.daily.lossKrw, 0);
  // 100만 원 입금으로 총자산은 늘었지만 실현손실 31만 원.
  const lost = {realizedKrw: -310000, feeTaxKrw: 10000};
  step = updateLoss(step.state, {day: '2026-12-28', balance: balance(10690000), realized: {daily: lost, weekly: lost, cumulative: lost}});
  assert.equal(step.view.daily.lossKrw, 310000);
  assert.equal(step.view.daily.stopped, true);
  assert.equal(step.view.weekly.stopped, false);
  // 회복해도 당일은 잠금 유지.
  step = updateLoss(step.state, {day: '2026-12-28', balance: balance(11000000), realized});
  assert.equal(step.view.daily.stopped, true);
  step = updateLoss(step.state, {day: '2026-12-29', balance: balance(11000000, 0, 11000000), realized});
  assert.equal(step.view.daily.stopped, false);
  // 평가손실 (입금으로 총자산이 그대로여도)
  step = updateLoss(step.state, {day: '2026-12-29', balance: balance(11000000, -350000, 11000000), realized});
  assert.equal(step.view.daily.stopped, true);
  // 주간·누적은 첫 관측 총자산 대비
  step = updateLoss(step.state, {day: '2026-12-30', balance: balance(8900000, 0, 8900000), realized});
  assert.equal(step.view.weekly.stopped, true);
  assert.equal(step.view.cumulative.stopped, true);
  step = updateLoss(step.state, {day: '2027-01-04', balance: balance(8900000, 0, 8900000), realized});
  assert.equal(step.view.weekly.stopped, false);
  assert.equal(step.view.cumulative.stopped, true);
});

test('전일 총자산이 없으면 당일 첫 관측을 기준으로, 실현손익을 모르면 확인 불가', () => {
  const zero = {realizedKrw: 0, feeTaxKrw: 0};
  const realized = {daily: zero, weekly: zero, cumulative: zero};
  const balance = total => ({totalAssetKrw: total, evalPnlKrw: 0, prevTotalAssetKrw: null});
  let step = updateLoss(null, {day: '2026-12-28', balance: balance(10000000), realized});
  step = updateLoss(step.state, {day: '2026-12-28', balance: balance(9690000), realized});
  assert.equal(step.view.daily.lossKrw, 310000);
  assert.equal(step.view.daily.stopped, true);
  step = updateLoss(null, {day: '2026-12-28', balance: balance(10000000), realized: {daily: null, weekly: zero, cumulative: zero}});
  assert.equal(step.view.daily.lossKrw, null);
  assert.match(check({loss: step.view}).join(), /일일 손실을 확인/);
});

// ---- Astra ----
const rows = [{id: 0, held: true, eligible: false, dayBps: 1, weekBps: 2, monthBps: 3, fromHighBps: -4, volumeRatioPct: 90,
  name: '비밀종목', symbol: '005930'}, {id: 1, held: false, eligible: true, dayBps: 1, weekBps: 2, monthBps: 3, fromHighBps: -4,
  volumeRatioPct: 110, cash: 12345678}];
const decisions = [{id:0,action: 'sell', reason: '약화'}, {id:1,action: 'buy', reason: '가'.repeat(120)}];

test('Astra 입력은 익명 지표뿐이고 규칙에 어긋난 답은 통째로 버린다', () => {
  const prompt = buildPrompt(rows);
  assert.doesNotMatch(prompt, /비밀종목|005930|12345678/);
  assert.equal([...validateAnswer(rows, decisions)[1].reason].length, 80);
  for (const bad of [[decisions[0]], [{action: 'buy', reason: 'x'}, decisions[1]],
    [decisions[0], {action: 'sell', reason: 'x'}], [decisions[0], {action: 'buy'}]])
    assert.throws(() => validateAnswer(rows, bad));
});

function fakeCodex({model = MODEL, status = 0, answer = {decisions}, hang = false} = {}) {
  const seen = {};
  const spawnImpl = (exe, args, options) => {
    Object.assign(seen, {exe, args, options});
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { seen.killed = true; };
    child.stdin = Object.assign(new EventEmitter(), {end: async input => {
      seen.input = input;
      if (hang) return;
      await writeFile(args[args.indexOf('--output-last-message') + 1], JSON.stringify(answer));
      child.stderr.emit('data', 'OpenAI Codex\nmodel: ' + model + '\n');
      child.emit('close', status);
    }});
    return child;
  };
  return {seen, spawnImpl};
}

test('Codex CLI 는 읽기 전용·비동기로 부르고 모델과 종료를 확인한다', async () => {
  const good = fakeCodex();
  const answer = await astraReview(rows, {spawnImpl: good.spawnImpl});
  assert.equal(answer[0].action, 'sell');
  assert.deepEqual(good.seen.args, codexArgs(good.seen.args[good.seen.args.indexOf('--output-schema') + 1],
    good.seen.args[good.seen.args.indexOf('--output-last-message') + 1]));
  assert.equal(good.seen.args[good.seen.args.indexOf('--sandbox') + 1], 'read-only');
  assert.equal(good.seen.args[good.seen.args.indexOf('-m') + 1], 'gpt-6.3-astra');
  assert.ok(!Object.keys(good.seen.options.env).some(k => /KIS|API_KEY|TOKEN/i.test(k)));
  await assert.rejects(astraReview(rows, {spawnImpl: fakeCodex({model: 'other'}).spawnImpl}), /모델/);
  await assert.rejects(astraReview(rows, {spawnImpl: fakeCodex({status: 1}).spawnImpl}), /실패/);
  const slow = fakeCodex({hang: true});
  await assert.rejects(astraReview(rows, {spawnImpl: slow.spawnImpl, timeoutMs: 20}), /끝나지 않았/);
  assert.equal(slow.seen.killed, true);
});

test('가상계좌는 같은 한도를 지키고 손실 기준에서 매수를 멈춘다', () => {
  const buy = (symbol, price, sector) => ({symbol, name: symbol, sector, price, action: 'buy'});
  let book = paperStep(newPaper(), {at: '2026-12-28T01:00:00Z', day: '2026-12-28',
    decisions: ['1', '2', '3', '4'].map(s => buy('00000' + s, 100000, 'A'))});
  const spent = Object.values(book.positions).reduce((sum, p) => sum + p.shares * p.avgPrice, 0);
  assert.ok(spent <= LIMITS.perSectorKrw);
  assert.ok(Object.values(book.positions).every(p => p.shares * p.avgPrice <= LIMITS.perStockKrw));
  assert.equal(book.fills[0].feeKrw, Math.ceil(book.fills[0].shares * 100000 * 0.001));
  book = paperStep(book, {at: '2026-12-28T02:00:00Z', day: '2026-12-28', prices: {'000001': 80000,'000002': 80000},
    decisions: [buy('000009', 50000, 'B')]});
  assert.equal(book.positions['000009'], undefined);
});

// ---- 엔진 ----
test('애프터마켓 고점 대비 익절 · 모의 SOR 주문은 승인 후에만 보내며 분석 회로에 근거를 남긴다',async t=>{
  const routes=[];
  const ctx=await setup(t,{start:'2026-12-30T16:10:00',astra:fakeAstra({buy:[]}),patch:(_,fake)=>({
    request:req=>{
      if(req.method==='POST')routes.push(req.params.EXCG_ID_DVSN_CD);
      return fake.request(req);
    }
  })});
  const symbol='005930';
  ctx.price[symbol]=77000;
  await ctx.run('refresh');
  await ctx.run('analyze');
  assert.equal(ctx.snap().proposals.some(p=>p.symbol===symbol),false);
  ctx.advance(60000);
  ctx.price[symbol]=74200;
  await ctx.run('analyze');
  const snap=ctx.snap(),p=snap.proposals.find(x=>x.symbol===symbol);
  assert.equal(snap.market.venue,'SOR');
  assert.equal(p.side,'sell');
  assert.equal(p.shares,5);
  assert.match(p.reason,/익절 검토/);
  assert.equal(circuitView(snap,'online').rows.find(r=>r.symbol===symbol)?.peakExit,'익절 검토');
  await assert.rejects(ctx.engine.autoApproveBatch({batch:snap.batch}),code('auth'));
  assert.equal(ctx.kis.posts,0);
  const {ticket}=await approve(ctx,p.id);
  await ctx.run('go',{id:p.id,ticket});
  assert.equal(ctx.kis.posts,1);
  assert.deepEqual(routes,['SOR']);
});

test('고점 대비 손절 제안도 전송 직전 가격 회복 또는 보유 수량 변경 시 보내지 않는다',async t=>{
  for(const change of ['price','shares']){
    let sold=false;
    const ctx=await setup(t,{astra:fakeAstra({buy:[]}),patch:(_,fake)=>({
      balance:async()=>{
        const b=await fake.balance();
        if(sold)Object.assign(b.holdings.find(h=>h.symbol==='005930'),{shares:4,sellable:4});
        return b;
      }
    })});
    await ctx.run('refresh');
    ctx.price['005930']=67800;
    await ctx.run('analyze');
    const p=ctx.snap().proposals.find(x=>x.symbol==='005930');
    assert.match(p.reason,/손절 검토/);
    const {ticket}=await approve(ctx,p.id);
    if(change==='price')ctx.price['005930']=68100;
    else sold=true;
    await assert.rejects(ctx.run('go',{id:p.id,ticket}));
    assert.equal(ctx.kis.posts,0);
  }
});

test('애프터마켓 15분 정기 회차 · 모델 응답 중 만료된 보유 시세 갱신 후 승인된 회차만 고점 매도',async t=>{
  const draft=fakeAstra({buy:[]});
  const ctx=await setup(t,{start:'2026-12-30T16:00:00',astra:async rows=>{
    ctx.advance(65000);
    return draft(rows);
  }});
  const symbol='005930';
  ctx.price[symbol]=77000;
  await ctx.run('refresh');
  await ctx.run('auto',{prepare:true,paper:false,intervalMin:15});
  await ctx.engine.tick();
  assert.equal(ctx.snap().daily.active,false);
  assert.equal(ctx.kis.posts,0);
  await ctx.run('refresh');
  const {id}=await ctx.run('daily.options');
  await ctx.run('daily.verify',{id,response:passkey});
  ctx.price[symbol]=74200;
  ctx.time.now=at('2026-12-30T16:15:00');
  await ctx.engine.tick();
  const {batch,daily}=ctx.snap();
  assert.equal(daily.ready,true);
  assert.deepEqual(batch.items.map(p=>[p.symbol,p.side,p.route]),[[symbol,'sell','SOR']]);
  const result=await ctx.engine.autoApproveBatch({batch});
  assert.equal(result.accepted.length,1);
  await assert.rejects(ctx.engine.autoApproveBatch({batch}));
  assert.equal(ctx.kis.posts,1);
});

test('손실 구 한도 잠금은 재시작과 인증 취소로 유지되고 새 당일 인증 후 잔고를 재검사한다',async t=>{
  const home=await mkdtemp(join(tmpdir(),'desk-daily-recheck-'));
  t.after(()=>rm(home,{recursive:true,force:true,maxRetries:10}));
  const first=await setup(t,{dirs:home});
  await first.run('refresh');
  await first.run('auto',{prepare:true,paper:false,intervalMin:15});
  await first.engine.close();
  const file=join(first.root,'state.json');
  const state=JSON.parse(await readFile(file,'utf8'));
  Object.assign(state.loss.daily,{stopped:true,lossKrw:69220});
  await writeFile(file,JSON.stringify(state));
  const ctx=await setup(t,{dirs:home});
  await ctx.run('refresh');
  assert.equal(ctx.snap().limits.daily.limitKrw,300000);
  assert.equal(ctx.snap().limits.daily.previousLimitKrw,100000);
  await ctx.run('daily.options');
  await ctx.run('daily.cancel');
  assert.equal(ctx.snap().limits.daily.stopped,true);
  const {id}=await ctx.run('daily.options');
  await ctx.run('daily.verify',{id,response:passkey});
  assert.equal(ctx.snap().limits.daily.stopped,false);
  assert.equal(ctx.snap().daily.active,true);
  assert.equal(ctx.kis.posts,0);
  assert.equal(JSON.parse(await readFile(file,'utf8')).loss.daily.stopped,false);
});

test('패스키 승인 → GO 한 번 → 접수·부분체결·체결 동기화', async t => {
  const ctx = await setup(t);
  const {p, result, ticket} = await send(ctx);
  assert.equal(ctx.kis.posts, 1);
  assert.match(result.orderNo, /^\d{10}$/);
  assert.ok(p.shares >= 1 && p.amountKrw <= 1000000);
  await assert.rejects(ctx.run('go', {id: p.id, ticket}), code('ticket'));
  await assert.rejects(ctx.run('approve.options', {id: p.id}), code('used'));
  assert.equal(orderFor(ctx.snap()).status, 'used');
  ctx.advance(3000);
  await ctx.run('sync');
  assert.equal(ctx.snap().orders[0].status, 'partial');
  ctx.advance(4000);
  await ctx.run('sync');
  const [order] = ctx.snap().orders;
  assert.equal(order.status, 'filled');
  assert.equal(order.source, 'app');
  assert.equal(order.filled, p.shares);
  assert.equal(ctx.snap().orders.length, 1);
  assert.equal(ctx.kis.posts, 1);
  const snap = ctx.snap();
  assert.equal(snap.account.mask, '****0000-01');
  assert.deepEqual(snap.pipeline.map(s => s.key), ['quotes', 'analysis', 'risk', 'approval', 'order', 'fill']);
  assert.equal(snap.pipeline.at(-1).state, 'ok');
  assert.ok(snap.equity.length >= 1 && snap.judgements.length >= 1 && snap.portfolio.holdings.length >= 3);
  assert.ok(snap.watch.every(w => w.bars.length >= 20));
});

test('마감 복기에서 최근 판단 200건이 교체돼도 해당 주문의 근거를 확인한다', async t => {
  const ctx = await setup(t);
  const {p} = await send(ctx);
  ctx.advance(7000);
  await ctx.run('sync');
  const original = ctx.snap().judgements.find(j => j.symbol === p.symbol && j.action === 'buy');
  assert.ok(original?.reason);
  for (let i = 0; i < 18; i++) {
    ctx.advance(60000);
    await ctx.run('analyze');
  }
  assert.equal(ctx.snap().judgements.length, 200);
  assert.ok(!ctx.snap().judgements.some(j => j.at === original.at));
  const ledger = JSON.parse(await readFile(join(ctx.root, 'state.json'), 'utf8'));
  const saved = ledger.orders.find(o => o.id === p.id);
  assert.equal(saved.status, 'filled');
  assert.equal(saved.decisionReason, original.reason);
  assert.ok(!Object.hasOwn(ctx.snap().orders[0], 'decisionReason'));
  assert.equal(ctx.kis.posts, 1);
});

test('같은 승인으로 GO 를 동시에 두 번 불러도 POST 는 한 번', async t => {
  const ctx = await setup(t);
  const p = await propose(ctx);
  const {ticket} = await approve(ctx, p.id);
  const results = await Promise.allSettled([ctx.run('go', {id: p.id, ticket}), ctx.run('go', {id: p.id, ticket})]);
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(ctx.kis.posts, 1);
});

test('주문 의도를 디스크에 남긴 뒤에만 POST 한다', async t => {
  let onDisk;
  const ctx = await setup(t, {patch: (client, kis, {root}) => ({request: async req => {
    if (req.method === 'POST') onDisk = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'));
    return kis.request(req);
  }})});
  const {p} = await send(ctx);
  assert.equal(onDisk.orders[0].status, 'sending');
  assert.equal(onDisk.orders[0].id, p.id);
  assert.deepEqual(onDisk.used, [p.id]);
});

test('장 밖 판단은 참고용이며 승인할 수 없다', async t => {
  for (const start of ['2026-12-27T10:00:00', '2026-12-28T07:45:00', '2026-12-28T15:21:00', '2026-12-31T10:00:00']) {
    const ctx = await setup(t, {start});
    const p = await propose(ctx);
    assert.equal(p.status, 'blocked', start);
    assert.ok(p.blocks.length);
    assert.equal(ctx.snap().analysis.reference, true);
    await assert.rejects(ctx.run('approve.options', {id: p.id}), code('blocked'));
    assert.equal(ctx.kis.posts, 0);
  }
});

test('휴장 조회 실패와 달력 휴장은 주문을 막는다', async t => {
  const ctx = await setup(t, {patch: () => ({isTradingDay: async () => { throw Error('down'); }})});
  const p = await propose(ctx);
  assert.equal(p.status, 'blocked');
  assert.match(ctx.snap().market.label, /확인 실패/);
});

test('승인 뒤 조건이 나빠지면 전송하지 않는다', async t => {
  const cases = [
    ['가격 1% 초과', c => { c.price['000660'] = 186000; }, {}],
    ['거래정지', c => { c.kis.scenario.halted = '000660'; }, {}],
    ['VI', c => { c.kis.scenario.vi = '000660'; }, {}],
    ['시세 조회 실패', c => { c.kis.scenario.offline = true; }, {}],
    ['주문가능 금액 없음', c => { c.kis.scenario.noCash = true; }, {}],
    ['손실 기준', c => { c.kis.scenario.loss = true; }, {}],
    ['KIS.STOP', c => writeFile(join(c.folder, 'KIS.STOP'), ''), {}],
    ['장 마감', c => { c.advance(40000); }, {start: '2026-12-28T15:19:30'}],
    ['ticket 만료', c => { c.advance(31000); }, {}],
  ];
  for (const [name, change, options] of cases) {
    const ctx = await setup(t, options);
    const p = await propose(ctx);
    const {ticket} = await approve(ctx, p.id);
    await change(ctx);
    await assert.rejects(ctx.run('go', {id: p.id, ticket}), error => typeof error.code === 'string', name);
    assert.equal(ctx.kis.posts, 0, name);
    assert.equal(ctx.snap().orders.filter(o => o.status !== 'rejected').length, 0, name);
  }
});

test('화면과 서버가 같은 시세 지연 기준으로 단건·목록·신규 당일 승인을 보류한다',async t=>{
  const ctx=await setup(t);
  await ctx.run('auto',{prepare:true,intervalMin:15});
  const p=await propose(ctx),batch=ctx.snap().batch;
  assert.ok(batch);
  assert.equal(ctx.snap().daily.canStart,true);
  ctx.advance(30001);
  const stale=ctx.snap();
  assert.equal(stale.connection.quotes,'stale');
  assert.equal(orderFor(stale).status,'blocked');
  assert.match(orderFor(stale).blocks.join(),/시세.*지연/);
  assert.equal(stale.batch,null);
  assert.equal(stale.daily.canStart,false);
  assert.match(stale.daily.reason,/시세.*지연/);
  await assert.rejects(ctx.run('approve.options',{id:p.id}),code('blocked'));
  await assert.rejects(ctx.run('batch.options',{batch}),code('changed'));
  await assert.rejects(ctx.run('daily.options'),code('blocked'));
  await ctx.run('refresh');
  assert.equal(orderFor(ctx.snap()).status,'ready');
  assert.equal(ctx.snap().daily.canStart,true);
  assert.equal(ctx.snap().daily.active,false);
  assert.equal(ctx.astra.calls.length,1);
  assert.equal(ctx.kis.posts,0);
});

test('다른 종목 수신이 정상이어도 해당 종목의 시세가 60초 지나면 승인을 막는다',async t=>{
  const ctx=await withLiveTick(t);
  const p=await propose(ctx);
  ctx.advance(60000);
  ctx.tick({symbol:'005930',price:71000,tradeTime:'10:01:00'});
  assert.equal(ctx.snap().connection.quotes,'stream');
  assert.equal(orderFor(ctx.snap()).status,'blocked');
  assert.equal(ctx.snap().batch,null);
  await assert.rejects(ctx.run('approve.options',{id:p.id}),code('blocked'));
  ctx.tick({symbol:p.symbol,price:p.limitPrice,tradeTime:'10:01:00'});
  assert.equal(orderFor(ctx.snap()).status,'ready');
  assert.equal(ctx.kis.posts,0);
});

test('패스키 검토 중 시세가 지연되면 인증을 완료해도 전송하거나 당일 권한을 만들지 않는다',async t=>{
  for(const kind of ['single','batch','daily']){
    const ctx=await setup(t);
    await ctx.run('auto',{prepare:true,intervalMin:15});
    const p=await propose(ctx);
    const request=kind==='single'?await ctx.run('approve.options',{id:p.id}):
      kind==='batch'?await ctx.run('batch.options',{batch:ctx.snap().batch}):await ctx.run('daily.options');
    ctx.advance(31000);
    assert.equal(ctx.snap().connection.quotes,'stale');
    const finish=kind==='single'?ctx.run('approve.verify',{id:p.id,response:passkey}):
      kind==='batch'?ctx.run('go',{batchId:request.batchId,response:passkey}):ctx.run('daily.verify',{id:request.id,response:passkey});
    await assert.rejects(finish);
    assert.equal(ctx.kis.posts,0);
    assert.equal(ctx.snap().daily.active,false);
  }
});

test('시계 조정으로 만료된 제안이 다시 살아나거나 미래의 제안이 승인되지 않는다', async t => {
  const ctx = await setup(t);
  const p = await propose(ctx);
  ctx.advance(300000);
  assert.equal(orderFor(ctx.snap()).status, 'expired');
  ctx.advance(-299000);
  assert.equal(orderFor(ctx.snap()).status, 'expired');
  await assert.rejects(ctx.run('approve.options', {id:p.id}), code('expired'));
  const newer = await propose(ctx);
  ctx.advance(-1);
  assert.equal(orderFor(ctx.snap()).status, 'expired');
  ctx.advance(2);
  await assert.rejects(ctx.run('approve.options', {id:newer.id}), code('expired'));
  assert.equal(ctx.kis.posts, 0);
});

test('화면 시각이 멈춰도 실제 경과 시간으로 단건 승인과 제안의 상한을 지킨다', async t => {
  let elapsed = 0;
  const ctx = await setup(t, {monotonic: () => elapsed});
  const p = await propose(ctx);
  const {ticket} = await approve(ctx, p.id);
  elapsed = 30000;
  await assert.rejects(ctx.run('go', {id:p.id, ticket}), code('expired'));
  assert.equal(orderFor(ctx.snap()).status, 'ready');
  elapsed = 300000;
  assert.equal(orderFor(ctx.snap()).status, 'expired');
  assert.equal(ctx.snap().batch, null);
  assert.equal(ctx.kis.posts, 0);
});

test('화면 시각과 별개로 60초가 지난 인증 요청은 단건·목록·당일 모두 무효다', async t => {
  let elapsed = 0;
  const ctx = await setup(t, {monotonic: () => elapsed});
  const p = await propose(ctx);
  await ctx.run('approve.options', {id:p.id});
  elapsed += 60000;
  await assert.rejects(ctx.run('approve.verify', {id:p.id, response:passkey}));
  const {batchId} = await ctx.run('batch.options', {batch:ctx.snap().batch});
  elapsed += 60000;
  await assert.rejects(ctx.run('go', {batchId, response:passkey}));
  await ctx.run('auto', {prepare:true, intervalMin:15});
  const daily = await ctx.run('daily.options');
  elapsed += 60000;
  await assert.rejects(ctx.run('daily.verify', {id:daily.id, response:passkey}));
  assert.equal(ctx.snap().daily.active, false);
  assert.equal(ctx.kis.posts, 0);
});

test('제안은 5분 뒤 만료되고, 다시 분석하면 이전 승인은 무효', async t => {
  const ctx = await setup(t);
  let p = await propose(ctx);
  ctx.advance(300000);
  assert.equal(orderFor(ctx.snap()).status, 'expired');
  await assert.rejects(ctx.run('approve.options', {id: p.id}), code('expired'));
  await ctx.run('analyze');
  p = orderFor(ctx.snap());
  const {ticket} = await approve(ctx, p.id);
  ctx.advance(1000);
  await ctx.run('analyze');
  assert.notEqual(orderFor(ctx.snap()).id, p.id);
  await assert.rejects(ctx.run('go', {id: p.id, ticket}), code('ticket'));
  assert.equal(ctx.kis.posts, 0);
});

test('외부에서 낸 같은 종목 미체결 주문이 있으면 차단', async t => {
  const ctx = await setup(t);
  const p = await propose(ctx);
  const {ticket} = await approve(ctx, p.id);
  ctx.kis.scenario.noFill = true;
  await ctx.kis.request({method: 'POST', path: '/uapi/domestic-stock/v1/trading/order-cash', tr: 'TTTC0012U',
    params: {CANO: '00000000', ACNT_PRDT_CD: '01', PDNO: '000660', ORD_DVSN: '00', ORD_QTY: '1', ORD_UNPR: '182000',
      EXCG_ID_DVSN_CD: 'KRX', SLL_TYPE: '', CNDT_PRIC: ''}});
  await assert.rejects(ctx.run('go', {id: p.id, ticket}), /미체결/);
  assert.equal(ctx.kis.posts, 1);
  assert.equal(ctx.snap().orders[0].source, 'external');
});

test('긴급 정지는 승인을 버리고, 해제에는 패스키가 필요하다', async t => {
  const ctx = await setup(t);
  const p = await propose(ctx);
  const {ticket} = await approve(ctx, p.id);
  await ctx.run('stop', {reason: '시험'});
  await assert.rejects(ctx.run('go', {id: p.id, ticket}), code('ticket'));
  await assert.rejects(ctx.run('approve.options', {id: p.id}), code('blocked'));
  await assert.rejects(ctx.run('resume.verify', {response: passkey}), code('auth'));
  assert.equal(ctx.snap().stop.active, true);
  await ctx.run('resume.options');
  await ctx.run('resume.verify', {response: passkey});
  assert.equal(ctx.snap().stop.active, false);
  await assert.rejects(ctx.run('approve.options', {id: p.id}), code('blocked'));
  assert.match(ctx.snap().proposals[0].blocks.join(' '), /정지 전 제안/);
  assert.equal(ctx.kis.posts, 0);
});

test('전송 직전에 긴급 정지하면 POST 하지 않는다', async t => {
  let ctx;
  ctx = await setup(t, {patch: (client, kis) => ({request: async req => {
    if (req.method === 'GET') await ctx.run('stop');
    return kis.request(req);
  }})});
  await assert.rejects(send(ctx), code('blocked'));
  assert.equal(ctx.kis.posts, 0);
});

test('응답 유실: 잠금 → 주문내역 1건 일치로 연결, 재전송 없음', async t => {
  const ctx = await setup(t, {scenario: {lostAck: true}, astra: fakeAstra({buy: [1, 3]})});
  await ctx.run('refresh');
  await ctx.run('analyze');
  const [first, second] = ctx.snap().proposals;
  const {ticket} = await approve(ctx, first.id);
  await assert.rejects(ctx.run('go', {id: first.id, ticket}), code('unconfirmed'));
  assert.equal(ctx.kis.posts, 1);
  assert.equal(ctx.snap().orders[0].status, 'unconfirmed');
  await assert.rejects(ctx.run('approve.options', {id: second.id}), /결과가 불명/);
  ctx.advance(10000);
  await ctx.run('sync');
  const [order] = ctx.snap().orders;
  assert.equal(order.status, 'filled');
  assert.match(order.orderNo, /^\d{10}$/);
  assert.equal(ctx.snap().orders.length, 1);
  assert.equal(ctx.kis.posts, 1);
});

test('접수 안 된 불명 주문은 잠긴 채로 남고, 해제에 패스키가 필요하며 재전송하지 않는다', async t => {
  const ctx = await setup(t, {scenario: {dropped: true}});
  await assert.rejects(send(ctx), code('unconfirmed'));
  ctx.advance(60000);
  await ctx.run('sync');
  const [order] = ctx.snap().orders;
  assert.equal(order.status, 'unconfirmed');
  await assert.rejects(ctx.run('unlock.verify', {id: order.id, response: passkey}), code('auth'));
  await ctx.run('unlock.options', {id: order.id});
  await ctx.run('unlock.verify', {id: order.id, response: passkey});
  assert.equal(ctx.snap().orders[0].status, 'cancelled');
  assert.match(ctx.snap().orders[0].note, /직접 확인/);
  assert.equal(ctx.kis.posts, 1);
});

test('POST 실패 원인 구분: 거부·전송 전 실패는 rejected, 통신·HTTP·형식 오류는 unconfirmed', async t => {
  const cases = [
    [kisError('KIS_REJECTED', '거부', {sent: true}), 'rejected'],
    [kisError('KIS_TOKEN_WAIT', '대기', {sent: false}), 'rejected'],
    [kisError('KIS_NETWORK', '끊김', {sent: true}), 'unconfirmed'],
    [kisError('KIS_HTTP', '500', {sent: true}), 'unconfirmed'],
    [kisError('KIS_INVALID', '형식', {sent: true}), 'unconfirmed'],
    [Error('unknown'), 'unconfirmed'],
    [null, 'unconfirmed'], // 접수번호 없는 성공 응답
  ];
  for (const [error, status] of cases) {
    let posts = 0;
    const ctx = await setup(t, {patch: (client, kis) => ({request: async req => {
      if (req.method !== 'POST') return kis.request(req);
      posts++;
      if (error) throw error;
      return {rt_cd: '0', output: {}, tr_cont: ''};
    }})});
    await assert.rejects(send(ctx), code(status));
    assert.equal(posts, 1);
    assert.equal(ctx.snap().orders[0].status, status);
    ctx.advance(60000);
    await ctx.run('sync');
    assert.equal(posts, 1);
  }
});

test('매도는 손실 기준에 걸려도 가능하다', async t => {
  const ctx = await setup(t, {scenario: {loss: true}, astra: fakeAstra({buy: [1], sell: [0]})});
  await ctx.run('refresh');
  await ctx.run('analyze');
  assert.equal(ctx.snap().limits.daily.stopped, true);
  assert.equal(orderFor(ctx.snap(), 'buy').status, 'blocked');
  const p = orderFor(ctx.snap(), 'sell');
  assert.equal(p.status, 'ready');
  const {ticket} = await approve(ctx, p.id);
  await ctx.run('go', {id: p.id, ticket});
  assert.equal(ctx.kis.posts, 1);
});

test('패스키 없이는 승인할 수 없고, 계좌 조회가 실패하면 키를 저장하지 않는다', async t => {
  let down = true;
  const ctx = await setup(t, {enroll: false, patch: (client, kis) => ({balance: async () => {
    if (down) throw Error('계좌 12345678 조회 실패');
    return kis.balance();
  }})});
  await ctx.run('enroll.options');
  await assert.rejects(ctx.run('enroll.verify', {response: passkey}),
    error => error.code === 'account' && !error.message.includes('12345678'));
  assert.equal(ctx.snap().account.enrolled, false);
  down = false;
  const p = await propose(ctx);
  assert.equal(p.status, 'blocked');
  await assert.rejects(ctx.run('approve.options', {id: p.id}), code('blocked'));
  await ctx.run('enroll.options');
  await ctx.run('enroll.verify', {response: passkey});
  await assert.rejects(ctx.run('enroll.options'), code('enrolled'));
  assert.equal(orderFor(ctx.snap()).status, 'ready');
});

test('재시작해도 기록이 남고, 전송 중에 꺼진 주문은 unconfirmed 로 잠긴다', async t => {
  const home = await mkdtemp(join(tmpdir(), 'desk-engine-'));
  t.after(() => rm(home, {recursive: true, force: true, maxRetries: 10}));
  const first = await setup(t, {dirs: home});
  const {p} = await send(first);
  await first.engine.close();
  const state = JSON.parse(await readFile(join(home, 'state', 'state.json'), 'utf8'));
  state.orders[0].status = 'sending';
  state.orders[0].orderNo = null;
  await writeFile(join(home, 'state', 'state.json'), JSON.stringify(state));
  const second = await setup(t, {dirs: home, fake: first.kis});
  const snap = second.snap();
  assert.equal(snap.account.enrolled, true);
  assert.equal(snap.orders[0].status, 'unconfirmed');
  assert.equal(snap.orders[0].id, p.id);
  assert.ok(snap.judgements.length && snap.equity.length && snap.events.length);
  assert.equal(first.kis.posts, 1);
});

test('손상된 판단 기록은 그대로 두고 화면 갱신과 새 회차를 메모리에서만 계속한다', async t => {
  const empty = {events:[],equity:[],judgements:[]};
  for (const raw of ['{',JSON.stringify({...empty,judgements:[null]}),JSON.stringify({...empty,forward:'다른 형식'}),
    JSON.stringify({...empty,events:[{at:'2026-02-31T01:00:00Z',message:'기록'}]}),
    JSON.stringify({...empty,forward:[{day:'2026-02-31',symbol:'000660',status:'pending',group:'passed'}]}),
    JSON.stringify({...empty,forward:[{day:'2026-02-01',exitDay:'2026-02-31',netBps:1,symbol:'000660',status:'scored',group:'passed'}]})]) {
    const home=await mkdtemp(join(tmpdir(),'stock-history-read-'));
    t.after(()=>rm(home,{recursive:true,force:true,maxRetries:10}));
    await mkdir(join(home,'state'));
    const file=join(home,'state','history.json');
    await writeFile(file,raw);
    const ctx=await setup(t,{dirs:home});
    assert.match(ctx.snap().connection.error,/판단 기록/);
    await ctx.run('refresh');
    await ctx.run('analyze');
    assert.equal(ctx.snap().circuit.state,'ok');
    assert.equal(ctx.snap().forward.pending,1);
    assert.match(ctx.snap().connection.error,/메모리/);
    assert.equal(ctx.kis.posts,0);
    await ctx.engine.close();
    assert.equal(await readFile(file,'utf8'),raw);
  }
});

test('일시적인 판단 기록 쓰기 오류는 노출하고 다음 정상 저장에서 해제한다', async t => {
  const ctx=await setup(t,{enroll:false});
  const file=join(ctx.root,'history.json');
  await mkdir(file);
  const until = async predicate => {
    for (let i=0;i<100&&!predicate();i++) await new Promise(done=>setTimeout(done,50));
    assert.ok(predicate());
  };
  await ctx.run('analyze');
  await until(()=>/판단 기록/.test(ctx.snap().connection.error));
  assert.equal(ctx.snap().circuit.state,'ok');
  assert.equal(ctx.snap().forward.pending,1);
  await rmdir(file);
  await ctx.run('analyze');
  await until(()=>ctx.snap().connection.error===null);
  const saved=JSON.parse(await readFile(file,'utf8'));
  assert.equal(saved.forward.length,1);
  assert.equal(saved.judgements.length,2*ctx.snap().analysis.judged);
  assert.equal(ctx.kis.posts,0);
});

test('상태 저장이 실패하면 승인을 폐기하고 저장 복구 후에도 이전 제안이 살아나지 않는다', async t => {
  const ctx=await setup(t);
  const p=await propose(ctx), {ticket}=await approve(ctx,p.id);
  const original=join(ctx.root,'state.json'), preserved=join(ctx.root,'state-test-copy.json');
  await rename(original,preserved);
  await mkdir(original);
  await ctx.run('auto',{paper:true});
  assert.match(ctx.snap().connection.error,/상태 저장/);
  assert.equal(orderFor(ctx.snap()).status,'blocked');
  assert.equal(ctx.snap().batch,null);
  await rmdir(original);
  await rename(preserved,original);
  await ctx.run('refresh');
  assert.equal(ctx.snap().connection.error,null);
  assert.equal(orderFor(ctx.snap()).status,'blocked');
  await assert.rejects(ctx.run('go',{id:p.id,ticket}));
  ctx.advance(1000);
  await ctx.run('analyze');
  assert.equal(orderFor(ctx.snap()).status,'ready');
  assert.equal(ctx.kis.posts,0);
});

test('주문 의도를 기록할 수 없는 순간에는 증권사 전송 전에 거부하고 복구 후 자동 재시도하지 않는다', async t => {
  const ctx=await setup(t);
  const p=await propose(ctx), {ticket}=await approve(ctx,p.id);
  const file=join(ctx.root,'state.json'), saved=join(ctx.root,'state-test-copy.json');
  await rename(file,saved);
  await mkdir(file);
  await assert.rejects(ctx.run('go',{id:p.id,ticket}),code('blocked'));
  const order=ctx.snap().orders.find(o=>o.id===p.id);
  assert.equal(order.status,'rejected');
  assert.equal(order.orderNo,null);
  assert.equal(ctx.kis.posts,0);
  await rmdir(file);
  await rename(saved,file);
  await ctx.run('refresh');
  assert.equal(ctx.snap().connection.error,null);
  const after=JSON.parse(await readFile(file,'utf8'));
  assert.equal(after.orders.find(o=>o.id===p.id).status,'rejected');
  await assert.rejects(ctx.run('go',{id:p.id,ticket}));
  await ctx.engine.tick();
  assert.equal(ctx.kis.posts,0);
});

test('간격 대기 중 인증 요청 취소와 전송 권한 자동 만료는 별도로 표시한다',async t=>{
  const ctx=await setup(t);
  const p=await propose(ctx);
  await ctx.run('approve.options',{id:p.id});
  await ctx.run('approve.cancel');
  const stage=()=>ctx.snap().pipeline.find(p=>p.key==='approval');
  assert.equal(stage().state,'waiting');
  await assert.rejects(ctx.run('approve.verify',{id:p.id,response:passkey}));
  const {ticket}=await approve(ctx,p.id);
  ctx.advance(30000);
  await ctx.engine.tick();
  assert.equal(stage().state,'idle');
  assert.match(stage().detail,/지났/);
  await assert.rejects(ctx.run('go',{id:p.id,ticket}));
  assert.equal(ctx.kis.posts,0);
});

test('다른 계좌에 묶인 폴더에서는 원래 주문·분석·모의 기록을 바꾸지 않는다', async t => {
  const home=await mkdtemp(join(tmpdir(),'desk-owner-check-'));
  t.after(()=>rm(home,{recursive:true,force:true,maxRetries:10}));
  const first=await setup(t,{dirs:home});
  await first.run('auto',{prepare:true,paper:true});
  await first.engine.tick();
  await first.engine.close();
  const files=['state.json','history.json','paper.json'].map(s=>join(first.root,s));
  const before=await Promise.all(files.map(f=>readFile(f)));
  const other=await setup(t,{dirs:home,enroll:false,patch:(_, fake)=>({
    account:{...fake.account,cano:'99999999'}
  })});
  assert.match(other.snap().lock,/다른 계좌/);
  await other.run('refresh');
  await other.run('auto',{prepare:true,paper:true});
  await other.engine.tick();
  assert.equal(other.astra.calls.length,0);
  assert.equal(other.snap().auto.nextAt,null);
  assert.equal(other.snap().account.enrolled,false);
  assert.equal(other.snap().paper.unavailable,true);
  await other.run('stop');
  await other.engine.close();
  for (const [i,file] of files.entries()) assert.ok(before[i].equals(await readFile(file)));
  assert.equal(other.kis.posts,0);
});

test('문법이 유효한 파일도 운용 간격·상태·수량이 잘못되면 잠그고 재기동 중 원본을 보존한다', async t => {
  const home = await mkdtemp(join(tmpdir(),'desk-shape-'));
  t.after(()=>rm(home,{recursive:true,force:true,maxRetries:10}));
  const first = await setup(t,{dirs:home});
  await first.run('auto',{prepare:true,paper:false});
  await first.run('refresh');
  await first.engine.close();
  const file = join(home,'state','state.json');
  const template = JSON.parse(await readFile(file,'utf8'));
  for (const alter of [
    d => { d.auto.intervalMin=0; }, d => { d.auto.paper='false'; },
    d => { d.auto.prepare=null; }, d => { d.loss='손상'; },
    d => { d.orders=[{id:'incomplete',status:'sending',shares:-1}]; },
    d => { d.used=[null]; }
  ]) {
    const data=structuredClone(template);
    alter(data);
    const raw=JSON.stringify(data);
    await writeFile(file,raw);
    const ctx=await setup(t,{dirs:home,enroll:false});
    assert.match(ctx.snap().lock,/손상/);
    await ctx.engine.start();
    await ctx.run('refresh');
    await ctx.engine.tick();
    assert.equal(ctx.snap().auto.nextAt,null);
    assert.equal(ctx.snap().batch,null);
    assert.equal(ctx.astra.calls.length,0);
    assert.equal(ctx.kis.posts,0);
    await ctx.engine.close();
    assert.ok((await readFile(file,'utf8'))===raw);
  }
});

test('손상되거나 사라진 상태 파일, 두 번째 프로세스는 주문을 잠근다', async t => {
  const home = await mkdtemp(join(tmpdir(), 'desk-engine-'));
  t.after(() => rm(home, {recursive: true, force: true, maxRetries: 10}));
  const first = await setup(t, {dirs: home});
  if (process.platform === 'win32') {
    const other = await setup(t, {dirs: home, enroll: false});
    assert.match(other.snap().lock, /다른 Stock/);
    const p = await propose(other);
    assert.equal(p.status, 'blocked');
    await other.engine.close();
  }
  await first.engine.close();
  const file = join(home, 'state', 'state.json');
  for (const damage of [() => writeFile(file, '{"version":1,'), () => unlink(file)]) {
    await damage();
    const ctx = await setup(t, {dirs: home, enroll: false});
    assert.match(ctx.snap().lock, /잠갔/);
    await assert.rejects(ctx.run('enroll.options'), code('locked'));
    const p = await propose(ctx);
    assert.equal(p.status, 'blocked');
    assert.equal(ctx.kis.posts, 0);
    await ctx.engine.close();
  }
});

test('전송 대기 중 정지·승인 만료·동시호가에 도달하면 승인 한 건을 폐기하고 재시도하지 않는다', async t => {
  for (const reason of ['stop', 'file', 'expiry', 'close']) {
    const start = reason === 'close' ? '2026-12-29T15:19:55' : '2026-12-29T09:10:00';
    let gates = 0;
    const ctx = await setup(t, {start, patch: (_, fake) => ({
      async request(req) {
        if (req.method !== 'POST') return fake.request(req);
        gates++;
        if (reason === 'stop') await ctx.run('stop');
        else if (reason === 'file') await writeFile(join(ctx.folder,'KIS.STOP'), '');
        else ctx.advance(reason === 'close' ? 6000 : 31000);
        assert.equal(typeof req.beforeSend, 'function');
        try { req.beforeSend(); } catch {
          throw kisError('KIS_BLOCKED', '전송 전 차단', {sent: false});
        }
        return fake.request(req);
      }
    })});
    const p = await propose(ctx), {ticket} = await approve(ctx, p.id);
    await assert.rejects(ctx.run('go', {id: p.id, ticket}), code('rejected'));
    await assert.rejects(ctx.run('go', {id: p.id, ticket}), code('ticket'));
    assert.equal(gates, 1);
    if (reason === 'file') assert.equal(ctx.snap().stop.active,true);
    assert.equal(ctx.kis.posts, 0);
  }
});

test('12월 29일 07:30~20:00 51회마다 현재가·일봉 재조회, 중간 중복·휴일 전송 없음', async t => {
  const ctx=await setup(t,{start:'2026-12-29T07:29:00'});
  let quote=0,daily=0;
  const q=ctx.client.quote,d=ctx.client.dailyBars;
  ctx.client.quote=async s=>{quote++;return q(s);};
  ctx.client.dailyBars=async (...args)=>{daily++;return d(...args);};
  await ctx.run('auto',{prepare:true,paper:true,intervalMin:15});
  await ctx.engine.tick();
  assert.equal(ctx.astra.calls.length,0);
  for(let i=0;i<51;i++){
    ctx.time.now=at('2026-12-29T07:30:00')+900000*i;
    quote=daily=0;
    await ctx.engine.tick();
    assert.equal(ctx.astra.calls.length,i+1);
    assert.ok(quote>=fakeStocks.length&&daily>=fakeStocks.length);
    if([0,1,32,50].includes(i)) assert.equal(ctx.snap().batch,null);
    ctx.advance(5000);
    await ctx.engine.tick();
    assert.equal(ctx.astra.calls.length,i+1);
  }
  for(const when of ['2026-12-29T20:15:00','2027-01-02T09:00:00']){
    ctx.time.now=at(when);await ctx.engine.tick();
    assert.equal(ctx.astra.calls.length,51);
  }
  assert.equal(ctx.kis.posts,0);
});

test('조회 실패한 종목의 이전 시세는 다음 분석에서 제외한다',async t=>{
  const ctx=await setup(t);
  await ctx.run('analyze');
  const q=ctx.client.quote,d=ctx.client.dailyBars;
  ctx.client.quote=async s=>{if(s===fakeStocks[1].symbol)throw Error('offline');return q(s)};
  ctx.client.dailyBars=async s=>{if(s===fakeStocks[2].symbol)throw Error('offline');return d(s)};
  await ctx.run('analyze');
  assert.equal(ctx.astra.calls[1].length,ctx.astra.calls[0].length-2);
});

test('불가능한 날짜와 비정상 가격·거래량은 해당 종목의 신규 판단에서만 제외한다',async t=>{
  const ctx=await setup(t,{start:'2026-03-10T11:00:00',astra:fakeAstra({buy:[]})});
  const daily=ctx.client.dailyBars;
  const rejected=['000660','373220','207940','005380'];
  ctx.client.dailyBars=async (s,n)=>{
    const rows=await daily(s,n);
    if (s===rejected[0]) {
      const march=rows.findIndex(b=>b.date>='2026-03-01');
      assert.ok(march>0);
      rows[march-1].date='2026-02-30';
    }
    if (s===rejected[1]) rows[5].close=0;
    if (s===rejected[2]) rows[5].volume=-1;
    if (s===rejected[3]) rows[5].open=0;
    return rows;
  };
  await ctx.run('analyze');
  const snap=ctx.snap();
  assert.equal(snap.analysis.judged,fakeStocks.length-rejected.length);
  assert.ok(snap.circuit.rows.every(r=>!rejected.includes(r.symbol)));
  assert.equal(ctx.kis.posts,0);
});

test('확정 목록 변조·취소·재사용 거부, 인증 1회로 매도 후 매수', async t=>{
  const sent=[];
  const ctx=await setup(t,{fillMs:0,astra:fakeAstra({sell:[0],buy:[1]}),
    patch:(_,kis,{time})=>({request:async req=>{
      if(req.method==='POST'){sent.push(time.now);time.now+=750;}
      return kis.request(req);
    }})});
  await ctx.run('analyze');
  const batch=ctx.snap().batch;
  assert.deepEqual(batch.items.map(p=>p.side),['sell','buy']);
  const bad=structuredClone(batch);bad.items[0].shares++;
  await assert.rejects(ctx.run('batch.options',{batch:bad}));
  const cancel=await ctx.run('batch.options',{batch});
  await ctx.run('batch.cancel',cancel);
  await assert.rejects(ctx.run('go',{batchId:cancel.batchId,response:passkey}));
  assert.equal(ctx.kis.posts,0);
  const {batchId}=await ctx.run('batch.options',{batch});
  const result=await ctx.run('go',{batchId,response:passkey});
  assert.equal(result.accepted.length,2,result.reason);
  assert.ok(ctx.snap().limits.cashPlan?.percent>0);
  assert.ok(sent[1]-sent[0]>=11750);
  await assert.rejects(ctx.run('go',{batchId,response:passkey}));
  assert.equal(ctx.kis.posts,2);
});

test('국내 현물 주식으로 확인되지 않으면 Astra에게 매수 대상으로 보내지 않고 매수 답도 거부한다', async t => {
  const ctx = await setup(t,{isCashStock:()=>false});
  await ctx.run('analyze');
  const rows=ctx.astra.calls[0];
  assert.ok(rows.length && rows.every(r=>r.eligible===false));
  assert.equal(ctx.snap().proposals.some(p=>p.side==='buy'),false);
  const forced = await setup(t,{isCashStock:()=>false,astra:async rows=>rows.map(r=>({action:r.held?'hold':'buy',reason:'강제 매수'}))});
  await forced.run('analyze').catch(()=>{});
  assert.equal(forced.snap().proposals.length,0);
  assert.equal(forced.kis.posts,0);
  assert.equal(ctx.kis.posts,0);
});
test('보유 중이어도 국내 현물 주식으로 확인되지 않으면 매도 승인 불가', async t => {
  const ctx = await setup(t,{isCashStock:()=>false,astra:fakeAstra({buy:[],sell:[0]})});
  const p = await propose(ctx,'sell');
  assert.equal(p.status,'blocked');
  assert.match(p.blocks.join(' '),/국내 현물/);
  await assert.rejects(ctx.run('approve.options',{id:p.id}),code('blocked'));
  assert.equal(ctx.kis.posts,0);
});

test('보유 일봉 누락은 보유 판단과 구분하며 누락 회차에 주문을 만들지 않는다',async t=>{
  const ctx=await setup(t,{astra:fakeAstra({buy:[]}),patch:client=>{
    const daily=client.dailyBars;
    return {dailyBars:async(symbol,...args)=>symbol===fakeStocks[0].symbol?[]:daily(symbol,...args)};
  }});
  await ctx.run('refresh');
  await ctx.run('auto',{prepare:true,paper:false,intervalMin:15});
  await ctx.engine.tick();
  const s=ctx.snap(),r=s.diagnostics.review;
  assert.ok(r.held>0);
  assert.equal(r.checked,r.held-1);
  assert.equal(r.buy+r.sell+r.peak,0);
  assert.equal(r.hold,ctx.astra.calls[0].length);
  assert.ok(s.diagnostics.active.some(c=>c.code==='sell_gap'));
  assert.equal(s.proposals.length,0);
  assert.equal(ctx.kis.posts,0);
  ctx.advance(86400000);
  assert.equal(ctx.snap().diagnostics.review,null);
});

test('정기 분석 실패 시 의사 진단 한 번, 다음 성공 후 정상 60초까지 복구 확인 중 유지', async t => {
  let calls=0;
  const ctx=await setup(t,{astra:async rows=>{
    if(++calls===1)throw Error('temporary test failure');
    return rows.map(()=>({action:'hold',reason:'관찰'}));
  }});
  const issue=()=>ctx.snap().diagnostics.active.find(x=>x.code==='analysis_failed');
  await ctx.run('refresh');
  await ctx.run('auto',{prepare:true,paper:false,intervalMin:15});
  await ctx.engine.tick();
  assert.equal(issue()?.confirming,false);
  await ctx.engine.tick();
  assert.equal(ctx.snap().events.filter(e=>e.message.startsWith('의사 에이전트 · 분석 실패')).length,1);
  assert.equal(ctx.snap().proposals.length,0);
  ctx.advance(15*60000);
  await ctx.engine.tick();
  assert.equal(calls,2);
  assert.equal(issue()?.confirming,true);
  ctx.advance(59999);
  await ctx.engine.tick();
  assert.ok(issue());
  ctx.advance(1);
  await ctx.engine.tick();
  assert.equal(issue(),undefined);
  assert.equal(ctx.snap().diagnostics.lastResolved.code,'analysis_failed');
  assert.equal(ctx.kis.posts,0);
});

test('자동 운용은 모의 체결과 승인 대기 제안까지만 하고 POST 하지 않는다', async t => {
  const astra = fakeAstra();
  const ctx = await setup(t, {astra});
  await ctx.run('refresh');
  await assert.doesNotReject(ctx.run('auto', {paper: true, prepare: true, intervalMin: 1}));
  assert.equal(ctx.snap().auto.intervalMin, 10);
  await ctx.engine.tick();
  let snap = ctx.snap();
  assert.equal(orderFor(snap).status, 'ready');
  assert.ok(snap.paper.fills.length >= 1);
  assert.ok(snap.paper.equityKrw <= LIMITS.capitalKrw);
  assert.ok(snap.events.some(e => e.message.startsWith('승인 대기')));
  const calls = astra.calls.length;
  ctx.advance(60000);
  await ctx.engine.tick();
  assert.equal(astra.calls.length, calls);
  ctx.advance(10 * 60000);
  await ctx.engine.tick();
  assert.ok(astra.calls.length > calls);
  assert.equal(ctx.kis.posts, 0);
  assert.equal(ctx.snap().orders.length, 0);
  // 정지 중이거나 장 밖에서는 돌지 않는다.
  const after = astra.calls.length;
  await ctx.run('stop');
  ctx.advance(11 * 60000);
  await ctx.engine.tick();
  assert.equal(astra.calls.length, after);
});

test('Astra 가 실패하면 판단과 제안을 만들지 않는다', async t => {
  const ctx = await setup(t, {astra: async () => { throw Error('Codex CLI가 실패했습니다.'); }});
  await ctx.run('refresh');
  await assert.rejects(ctx.run('analyze'), code('astra'));
  const snap = ctx.snap();
  assert.equal(snap.judgements.length, 0);
  assert.equal(snap.proposals.length, 0);
  assert.match(snap.analysis.error, /Codex/);
  assert.equal(snap.pipeline[1].state, 'blocked');
});

test('토큰 대기 이유를 화면에 보이고 조회를 쉰다', async t => {
  let calls = 0, blocked = true;
  const gate = () => {
    if (blocked) throw kisError('KIS_TOKEN_WAIT', '접근 토큰은 1분에 한 번만 발급합니다.', {retryAfterMs: 61000, sent: false});
  };
  const ctx = await setup(t, {patch: (client, kis) => ({
    quote: async symbol => { calls++; gate(); return kis.quote(symbol); },
    orders: async query => { gate(); return kis.orders(query); },
  })});
  await ctx.run('refresh');
  assert.equal(calls, 1);
  assert.match(ctx.snap().connection.error, /인증 대기/);
  await ctx.engine.tick();
  assert.equal(calls, 1);
  blocked = false;
  ctx.advance(62000);
  await ctx.engine.tick();
  assert.ok(calls > 1);
  assert.equal(ctx.snap().connection.error, null);
});

test('거래 시각이 오래된 틱은 가격을 바꾸지 않는다', async t => {
  let push, status;
  const ctx = await setup(t, {patch: () => ({stream: (symbols, handlers) => {
    push = handlers.onTick;
    status = handlers.onStatus;
    return {update() {}, close() {}};
  }})});
  await ctx.engine.start();
  await ctx.run('refresh');
  status('open');
  const tick = (price, tradeTime, extra = {}) => push({symbol: '005930', price, change: 0, changeRate: 0, volume: 1,
    tradeDay: '2026-12-28', tradeTime, at: new Date(ctx.time.now).toISOString(), halted: false, ...extra});
  const now = () => ctx.snap().watch.find(w => w.symbol === '005930').price;
  tick(72000, '09:30:00');
  assert.equal(now(), base['005930']);
  assert.notEqual(ctx.snap().connection.quotes, 'stream');
  tick(72100, '09:59:59');
  assert.equal(now(), 72100);
  assert.equal(ctx.snap().connection.quotes, 'stream');
  tick(72500, '09:59:59');
  tick(72700, '09:59:58', {volume: 3});
  tick(72900, '10:00:00', {volume: 0});
  tick(73100, undefined);
  tick(73200, '10:00:00', {halted: undefined});
  assert.equal(now(), 72100);
  tick(72300, '09:59:59', {volume: 2});
  assert.equal(now(), 72300, '같은 초의 다음 체결은 반영한다');
  status('closed');
  tick(73400, '10:00:00');
  status('open');
  assert.equal(now(), 72300);
  assert.notEqual(ctx.snap().connection.quotes, 'stream');
  tick(73500, '09:59:59', {volume: 2});
  assert.notEqual(ctx.snap().connection.quotes, 'stream');
  tick(73700, '10:00:00', {volume: 3});
  assert.equal(ctx.snap().connection.quotes, 'stream');
  ctx.advance(20000);
  tick(74000, '10:00:00', {volume: 4});
  assert.equal(now(), 73700);
  assert.notEqual(ctx.snap().connection.quotes, 'stream');
});

test('열린 연결의 일시 오류는 새 정상 체결로만 복귀하고 실제 종료 뒤에는 복귀하지 않는다',async t=>{
  let h,renewed=0;
  const ctx=await setup(t,{patch:()=>({stream(symbols,handlers){
    h=handlers;
    return {update(){},close(){},renew(){renewed++;return true;}};
  }})});
  await ctx.engine.start();
  const p=await propose(ctx);
  const push=change=>h.onTick({symbol:p.symbol,price:182000,volume:200,halted:false,
    tradeDay:'2026-12-28',tradeTime:'10:00:00',...change});
  const active=()=>ctx.snap().connection.quotes==='stream';
  h.onStatus('error');
  push({});
  assert.equal(active(),false,'한 번도 열리지 않은 연결');
  h.onStatus('open');
  push({});
  assert.equal(active(),true);
  h.onStatus('error');
  h.onStatus('error');
  for(const change of [{},{tradeTime:'09:00:00'},{volume:0},{symbol:'999999'},{halted:true}]){
    push(change);
    assert.equal(active(),false);
  }
  ctx.advance(1000);
  push({volume:201,tradeTime:'10:00:01'});
  assert.equal(active(),true,'실제 열렸던 연결의 새 체결로 복귀');
  await ctx.engine.tick();
  assert.equal(ctx.snap().repair.code,'stream');
  assert.equal(orderFor(ctx.snap()).status,'blocked','복구해도 이전 정지 신호를 지우지 않는다');
  assert.equal(renewed,0);
  h.onStatus('closed');
  h.onStatus('error');
  push({volume:202,tradeTime:'10:00:01'});
  assert.equal(active(),false);
  h.onStatus('open');
  push({volume:203,tradeTime:'10:00:01'});
  assert.equal(active(),true);
  assert.equal(ctx.kis.posts,0);
});

test('후보는 회차별로 한 번만 알리고, 만료하면 Grok 파일에서도 사라진다', async t => {
  const files = [];
  const ctx = await setup(t, {notify: file => files.push(file)});
  const p = await propose(ctx);
  assert.equal(p.status,'ready');
  assert.ok(p.review.history);
  await ctx.engine.tick();
  await ctx.engine.tick();
  assert.deepEqual(files,[join(ctx.desktop,'Stock Grok Alerts.json')]);
  const feed = async () => JSON.parse(await readFile(files[0],'utf8'));
  assert.equal((await feed()).candidates[0].symbol,p.symbol);
  ctx.advance(31000);
  await ctx.engine.tick();
  assert.equal(files.length,1);
  ctx.advance(269000);
  await ctx.engine.tick();
  assert.equal((await feed()).status,'idle');
  assert.equal(ctx.snap().orders.filter(o=>o.source==='app').length,0);
});

test('미등록 후보는 등록 필요로만 알리고 긴급 정지 즉시 내보내기에서 제외한다', async t => {
  const files = [];
  const ctx = await setup(t, {enroll:false, notify:file => files.push(file)});
  const p = await propose(ctx);
  assert.equal(p.status,'blocked');
  assert.equal(p.registrationRequired,true);
  await ctx.engine.tick();
  await ctx.engine.tick();
  assert.equal(files.length,1);
  const feed = async () => JSON.parse(await readFile(files[0],'utf8'));
  assert.equal((await feed()).registrationRequired,true);
  await assert.rejects(ctx.run('approve.options',{id:p.id}));
  await ctx.run('stop');
  await ctx.engine.tick();
  await ctx.engine.tick();
  assert.equal((await feed()).status,'idle');
  assert.equal(ctx.snap().orders.filter(o=>o.source==='app').length,0);
});

test('조회 전용 내보내기에는 계좌·잔고·수량·주문번호가 없다', async t => {
  const ctx = await setup(t);
  const {result} = await send(ctx);
  ctx.advance(60000);
  await ctx.run('sync');
  await ctx.engine.tick();
  const json = await readFile(join(ctx.desktop, 'Stock Grok.json'), 'utf8');
  const markdown = await readFile(join(ctx.desktop, 'Stock Grok.md'), 'utf8');
  const data = JSON.parse(json);
  assert.equal(data.readOnly, true);
  assert.ok(data.quotes.length === 12 && data.judgements.length > 0 && data.pipeline.length === 6);
  for (const text of [json, markdown]) {
    assert.ok(!text.includes(result.orderNo));
    assert.doesNotMatch(text, /0000-01|00000000|shares|orderNo|deposit|totalAsset|holdings|sellable|ticket/);
    assert.ok(!text.includes(String(ctx.snap().portfolio.totalAssetKrw)));
  }
});

test('소스에 자동 승인·전송 경로가 없다', async () => {
  const read = name => readFile(new URL('../desk-app/lib/' + name, import.meta.url), 'utf8');
  const engine = await read('engine.js');
  assert.equal(engine.match(/submitCash\(/g).length, 1);
  assert.doesNotMatch(engine.replace(/^\s*\/\/.*$/gm, ''), /actions\.go\b|actions\['approve|action\('(go|approve)/);
  for (const name of ['paper.js', 'risk.js', 'astra.js', 'export.js', 'store.js'])
    assert.doesNotMatch((await read(name)).replace(/^\s*\/\/.*$/gm, ''), /submitCash|kis-live-cash|order-cash/, name);
});

test('자동 회차가 도는 중에 승인한 제안은 바뀌지 않는다', async t => {
  let release, waiting;
  const inner = fakeAstra();
  let hold = false;
  const astra = async rows => {
    if (hold) await new Promise(done => { release = done; waiting(); });
    return inner(rows);
  };
  const ctx = await setup(t, {astra});
  const p = await propose(ctx);
  hold = true;
  const entered = new Promise(done => { waiting = done; });
  await ctx.run('auto', {prepare: true});
  const ticking = ctx.engine.tick();
  await entered;
  const {ticket} = await approve(ctx, p.id);
  release();
  await ticking;
  assert.equal(orderFor(ctx.snap()).id, p.id);
  await ctx.run('go', {id: p.id, ticket});
  assert.equal(ctx.kis.posts, 1);
});

test('다른 실전 주문 앱이 등록되면 등록·승인·전송을 모두 막고, 없어지면 풀린다', async t => {
  const d = await setup(t, {otherDesk: true});
  const other = join(d.home, 'desktop-live.json');
  const posts = () => d.kis.posts;
  await d.run('refresh');
  await d.run('analyze');
  const p = d.snap().proposals.find(x => x.status === 'ready');
  assert(p);
  await d.run('approve.options', {id: p.id});
  const {ticket} = await d.run('approve.verify', {id: p.id, response: passkey});
  await writeFile(other, '{}'); // 인증이 끝난 뒤 다른 앱이 등록된 경우
  await assert.rejects(d.run('go', {id: p.id, ticket}));
  assert.equal(posts(), 0);
  assert.equal(d.snap().orders.length, 0);
  assert.match(d.snap().lock, /다른 실전 주문 앱/);
  await assert.rejects(d.run('approve.options', {id: p.id}));
  await unlink(other);
  await d.run('approve.options', {id: p.id});
  assert.equal(d.snap().lock, null);
  const e = await setup(t, {otherDesk: true, enroll: false});
  await writeFile(join(e.home, 'desktop-live.json'), '{}');
  await assert.rejects(e.run('enroll.options'), code('locked'));
  assert.equal(e.snap().account.enrolled, false);
});

test('패스키 등록 실패는 이유를 기록하고, 키와 임의 문자열은 남기지 않는다', async t => {
  let down = true;
  const d = await setup(t, {enroll: false, patch: (client, kis) => ({balance: async () => {
    if (down) throw Error('계좌 12345678 조회 실패');
    return kis.balance();
  }})});
  const last = () => d.snap().events.find(e => e.message.startsWith('패스키 등록 실패'))?.message ?? '';
  await d.run('enroll.failed', {reason: 'NotAllowedError'});
  assert.match(last(), /60초/);
  await d.run('enroll.failed', {reason: '<b>secret</b>'});
  assert.ok(!JSON.stringify(d.snap().events).includes('secret'));
  await assert.rejects(d.run('enroll.verify', {response: passkey}), code('auth'));
  assert.match(last(), /60초가 지났거나/);
  await d.run('enroll.options');
  await assert.rejects(d.run('enroll.verify', {response: passkey}), code('account'));
  assert.match(last(), /실계좌 조회에 실패/);
  assert.ok(!last().includes('12345678'));
  assert.equal(d.snap().account.enrolled, false);
  down = false;
  await d.run('enroll.options');
  await d.run('enroll.verify', {response: passkey});
  assert.equal(d.snap().account.enrolled, true);
});

test('회차 앞 주문이 미체결이면 승인 시간 경과 후 나머지 전송 중단',async t=>{
  const ctx=await setup(t,{astra:fakeAstra({sell:[0],buy:[1]}),fillMs:60000,
    patch:(c,k,{time})=>{const orders=c.orders;return {orders:async (...args)=>{
      if(k.posts>0)time.now+=31000;
      return orders(...args);
    }}}});
  await ctx.run('analyze');
  const {batchId}=await ctx.run('batch.options',{batch:ctx.snap().batch});
  const result=await ctx.run('go',{batchId,response:passkey});
  assert.equal(result.stopped,true);
  assert.equal(result.accepted.length,1);
  assert.equal(ctx.kis.posts,1);
});

test('예비 100종목 시세·일봉 두 회차 재조회와 집중 판단 40종목, 보유 우선',async t=>{
  const list=[...fakeStocks,...Array.from({length:100-fakeStocks.length},(_,i)=>({symbol:String(800000+i),name:'시험'+i,market:'KOSPI'}))];
  const prices=new Set(), daily=new Set();
  const ctx=await setup(t,{universe:async()=>list,astra:fakeAstra({buy:[]}),
    patch:(_,kis)=>({
      quote:async s=>{prices.add(s);return {...await kis.quote(fakeStocks[1].symbol),symbol:s};},
      dailyBars:async s=>{daily.add(s);return kis.dailyBars(fakeStocks[1].symbol,60);}
    })});
  for(let i=0;i<2;i++){
    prices.clear();daily.clear();
    await ctx.run('analyze');
    assert.equal(prices.size,100);
    assert.equal(daily.size,100);
    assert.equal(ctx.astra.calls[i].length,40);
    assert.equal(ctx.astra.calls[i][0].held,true);
    const review=ctx.snap().diagnostics.review;
    assert.equal(review.checked,ctx.astra.calls[i].filter(r=>r.held).length);
    assert.equal(review.checked,review.held);
    assert.equal(review.hold,40);
    assert.ok(ctx.snap().watch[0].study.ma20>0);
    ctx.advance(900000);
  }
});

test('매수 판단에 완료 1분봉 반영, 후속 위험 제목 감지 시 승인 후에도 주문 차단',async t=>{
  let warning=false;
  const ctx=await setup(t,{patch:(_,kis)=>({minuteBars:kis.minuteBars,headlines:async s=>warning?[{
    data_dt:'20261228',data_tm:'095800',iscd1:s,hts_pbnt_titl_cntt:'거래정지 관련 공시'}]:[]})});
  await propose(ctx);
  assert.equal(ctx.astra.calls[0][1].minuteReady,true);
  const batch=ctx.snap().batch;
  const {batchId}=await ctx.run('batch.options',{batch});
  assert.equal(ctx.astra.calls[0][1].highRisk,0);
  warning=true;
  const result=await ctx.run('go',{batchId,response:passkey});
  assert.equal(result.stopped,true);assert.equal(ctx.kis.posts,0);
  assert.match(result.reason,/위험/);
});
for(const complete of [true,false])test('승인 대기 중 1분봉 결측 시 직전 확정 15분봉 '+(complete?'유지':'없으면 차단'),async t=>{
  let missing=false;
  const ctx=await setup(t,{patch:(_,kis)=>({minuteBars:async(...a)=>missing?[]:(await kis.minuteBars(...a)).filter(r=>complete||r.minute>=595),headlines:kis.headlines})});
  await propose(ctx);
  assert.ok(ctx.snap().batch);
  missing=true;ctx.advance(120000);
  await ctx.engine.tick();
  assert.equal(!!ctx.snap().batch,complete);assert.equal(ctx.kis.posts,0);
});

test('모의 투자는 당일 청산과 재진입을 막고 다음 거래일 매도 허용',()=>{
  const stock={symbol:'005930',name:'시험',sector:'전기',price:50000};
  const run=(book,day,action)=>paperStep(book,{at:day+'T01:30:00Z',day,decisions:[{...stock,action}]});
  const buy=run(newPaper(),'2026-12-28','buy');
  const hold=run(buy,'2026-12-28','sell');
  assert.equal(hold.fills.length,1);
  const sold=run(hold,'2026-12-29','sell');
  assert.equal(sold.fills.length,2);
  assert.equal(run(sold,'2026-12-29','buy').fills.length,2);
});

test('11초 간격 대기 중 긴급 정지 시 두 번째 주문 금지',async t=>{
  let stopped=false;
  const ctx=await setup(t,{fillMs:0,astra:fakeAstra({sell:[0],buy:[1]}),
    gapHook:async()=>{if(!stopped){stopped=true;await ctx.run('stop');}}});
  await ctx.run('analyze');
  const {batchId}=await ctx.run('batch.options',{batch:ctx.snap().batch});
  const result=await ctx.run('go',{batchId,response:passkey});
  assert.equal(stopped,true);
  assert.equal(result.stopped,true);
  assert.equal(ctx.kis.posts,1);
});

test('동시 동기화에서 잔고·체결·동일 기간 손익 조회는 한 번만 실행',async t=>{
  const calls={balance:0,orders:0,realizedPnl:0};
  const ctx=await setup(t,{patch:(_,kis)=>Object.fromEntries(Object.keys(calls).map(k=>[k,async(...args)=>{
    calls[k]++;return kis[k](...args);
  }]))});
  calls.balance=0;
  await Promise.all([ctx.run('sync'),ctx.run('sync')]);
  assert.deepEqual(calls,{balance:1,orders:1,realizedPnl:1});
  await ctx.run('sync');
  assert.equal(calls.orders,2);
});

test('확인된 미체결 매수는 잔량과 비용을 한 번만 예약하고 다른 종목 전송 허용',async t=>{
  const ctx=await setup(t,{scenario:'noFill',astra:fakeAstra({buy:[1,3]})});
  await ctx.run('analyze');
  const batch=ctx.snap().batch;
  assert.equal(batch.items.length,2);
  const {batchId}=await ctx.run('batch.options',{batch});
  const result=await ctx.run('go',{batchId,response:passkey});
  assert.equal(result.accepted.length,2,result.reason);
  assert.equal(ctx.kis.posts,2);
  await ctx.run('sync');
  const snap=ctx.snap();
  assert.ok(snap.orders.every(o=>o.status==='open'));
  const reserve=batch.items.reduce((n,p)=>n+p.amountKrw+p.feeKrw,0);
  assert.equal(snap.limits.reservedBuyKrw,reserve);
  const holdings=(await ctx.kis.balance()).holdings;
  const invested=holdings.reduce((n,h)=>n+Math.max(h.value,Math.ceil(h.avgPrice*h.shares)),0);
  assert.equal(snap.limits.investedKrw,invested+reserve);
  await ctx.run('auto',{prepare:true,intervalMin:15});
  assert.equal(ctx.snap().daily.canStart,true);
  await ctx.run('daily.options');
  await ctx.run('daily.cancel');
  await ctx.run('analyze');
  assert.equal(ctx.snap().batch,null);
  assert.equal(ctx.kis.posts,2);
});

test('부분체결 매수는 남은 수량만 예약하고 원장 누락·금액 불일치 시 전 종목 보류',async t=>{
  let fault='';
  const ctx=await setup(t,{scenario:'partialOnly',astra:fakeAstra({buy:[1,3]}),
    patch:(_,kis)=>({orders:async q=>{
      const rows=await kis.orders(q);
      if(fault==='missing')return [];
      if(fault==='wrong')return rows.map(o=>({...o,price:o.price+100}));
      if(fault==='quantity')return rows.map(o=>({...o,remaining:o.remaining+1}));
      return rows;
    }})});
  const {p}=await send(ctx);
  ctx.advance(4000);
  await ctx.run('sync');
  const [o]=ctx.snap().orders;
  assert.equal(o.status,'partial');
  const amount=(p.shares-o.filled)*p.limitPrice;
  assert.equal(ctx.snap().limits.reservedBuyKrw,amount+Math.ceil(amount/1000));
  assert.equal(ctx.snap().batch.items.length,1);
  for(fault of ['missing','wrong','quantity']){
    await ctx.run('sync');
    assert.equal(ctx.snap().batch,null);
    assert.equal(ctx.snap().limits.reservedBuyKrw,null);
  }
  assert.equal(ctx.kis.posts,1);
});
test('미체결 매도 대금은 선반영하지 않고 보유액을 그대로 유지',async t=>{
  const ctx=await setup(t,{scenario:'noFill',astra:fakeAstra({sell:[0],buy:[1]})});
  const p=await propose(ctx,'sell'),before=ctx.snap().limits.investedKrw;
  const {ticket}=await approve(ctx,p.id);
  await ctx.run('go',{id:p.id,ticket});
  await ctx.run('sync');
  assert.equal(ctx.snap().limits.investedKrw,before);
  assert.equal(ctx.snap().limits.reservedBuyKrw,0);
  assert.equal(ctx.snap().batch.items[0].side,'buy');
});

test('정확히 5분에는 유지, 초과 뒤 앱 부분체결 잔량만 취소하고 원장 확인 후 한도 반환',async t=>{
  let cancelled=false,requests=0;
  const ctx=await setup(t,{scenario:'partialOnly',patch:(_,kis)=>({
    orders:async q=>(await kis.orders(q)).map(r=>cancelled?{...r,status:'partial-cancelled',cancelled:r.remaining,remaining:0}:r),
    cancelRemainder:async (r,claim,verify)=>{
      assert.ok(r.filled>0&&r.remaining>0);
      assert.equal(r.shares-r.filled,r.remaining);
      await claim();verify();requests++;cancelled=true;
    }
  })});
  await send(ctx);
  ctx.advance(300000);
  await ctx.engine.tick();
  assert.equal(requests,0);
  ctx.advance(1);
  await ctx.engine.tick();
  assert.equal(requests,1);
  assert.equal(ctx.snap().orders[0].status,'partial-cancelled');
  assert.equal(ctx.snap().limits.reservedBuyKrw,0);
  assert.equal(ctx.kis.posts,1);
});

test('취소 결과 유실 시 재요청 금지, 예약 금액 유지',async t=>{
  let requests=0;
  const ctx=await setup(t,{scenario:'noFill',patch:()=>({
    cancelRemainder:async(r,claim,verify)=>{await claim();verify();requests++;throw Error('offline');}
  })});
  await send(ctx);
  ctx.advance(301000);
  await ctx.engine.tick();
  ctx.advance(61000);
  await ctx.engine.tick();
  assert.equal(requests,1);
  assert.ok(ctx.snap().limits.reservedBuyKrw>0);
  assert.match(ctx.snap().orders[0].note,/재전송 없음/);
});
test('외부 미체결은 자동 취소 대상에서 제외',async t=>{
  let count=0;
  const ctx=await setup(t,{scenario:'noFill',patch:()=>({cancelRemainder:async()=>{count++;}})});
  await ctx.kis.request({method:'POST',path:'/uapi/domestic-stock/v1/trading/order-cash',tr:'TTTC0012U',
    params:{CANO:'00000000',ACNT_PRDT_CD:'01',PDNO:'000660',ORD_DVSN:'00',ORD_QTY:'1',ORD_UNPR:'182000',
    EXCG_ID_DVSN_CD:'SOR',SLL_TYPE:'',CNDT_PRIC:''}});
  ctx.advance(301000);
  await ctx.engine.tick();
  assert.equal(count,0);
  assert.equal(ctx.snap().orders[0].source,'external');
});

test('취소확인수량 0이어도 앱 취소 시각·후속 행·취소 가능 잔량까지 모두 대조 후에만 한도 해제',async t=>{
  let attempted=false,possible=2,childQty=1;
  const ctx=await setup(t,{scenario:'noFill',patch:(_,kis)=>({
    cancelRemainder:async(r,claim,verify)=>{await claim();verify();attempted=true;throw Error('lost reply');},
    remainingFor:async()=>possible,
    orders:async q=>{
      const rows=await kis.orders(q);
      if(!attempted)return rows;
      const a={...rows[0],remaining:0};
      return [a,{...a,orderNo:'0000004567',originalNo:a.orderNo,shares:childQty,time:'10:05:01',price:0}];
    }
  })});
  const {p}=await send(ctx);
  ctx.advance(301000);
  await ctx.engine.tick();
  assert.equal(ctx.snap().limits.reservedBuyKrw,null);
  childQty=p.shares;
  await ctx.run('sync');
  assert.equal(ctx.snap().limits.reservedBuyKrw,null);
  possible=0;
  await ctx.run('sync');
  assert.equal(ctx.snap().orders.length,1);
  assert.equal(ctx.snap().orders[0].status,'cancelled');
  assert.equal(ctx.snap().limits.reservedBuyKrw,0);
  assert.equal(ctx.kis.posts,1);
});

test('고가주 신규 1주 예외는 수량 산정과 전송 직전 검사에 동일하게 적용한다', () => {
  const symbol='000001',sector='A';
  const held=exposure({holdings:[],orders:[],sectorOf:()=>sector});
  for(const price of [1000000,1001000,1200000]){
    assert.equal(maxShares({symbol,sector,held,price,cashKrw:2000000}),1);
    assert.deepEqual(check({price}),[]);
  }
  const price=1200000;
  assert.equal(maxShares({symbol,sector,held,price,cashKrw:1201199}),0);
  assert.equal(maxShares({symbol,sector,held,price:1201000,cashKrw:2000000}),0);
  assert.match(check({price:1201000}).join(),/종목당/);
  assert.match(check({price:600000,shares:2}).join(),/종목당/);
  assert.match(check({price,balance:{holdings:[holding(symbol,1,100000)]}}).join(),/종목당/);
  assert.match(check({price,balance:{holdings:[holding('000002',2,650000)]}}).join(),/업종당/);
  assert.match(check({price,orders:[{symbol,side:'buy',status:'open',price,remaining:1}]}).join(),/미체결/);
  assert.match(check({price,buyable:{amountKrw:1200000,shares:1}}).join(),/주문 가능/);
});

test('시장 강약에 따른 현금 비중과 시세 누락 및 미체결 잔액 반영',()=>{
  const breadth=(up)=>Array.from({length:100},(_,i)=>i<up?1:-1);
  assert.equal(cashTarget(breadth(10),100,-2.5),38);
  assert.equal(cashTarget(breadth(30),100,-0.4),30);
  assert.equal(cashTarget(breadth(90),100,1),5);
  assert.equal(cashTarget(breadth(90),100,1,38),33);
  assert.equal(cashTarget(Array(100).fill(0),100,0),20);
  assert.equal(cashTarget(Array(100).fill(-4),100,-4),50);
  assert.ok(cashTarget(breadth(10),100,0)<cashTarget(Array(100).fill(-4),100,0));
  assert.equal(cashTarget(breadth(90),100,null),null);
  assert.equal(cashTarget(breadth(90).slice(0,79),100,1),null);
  const balance={totalAssetKrw:10000000,d2DepositKrw:5500000,stockValueKrw:4500000,holdings:[holding('000002',2,2250000)]};
  const held={reservedBuyKrw:200000,unknown:[]};
  assert.equal(cashPlan(balance,50,held).availableKrw,300000);
  assert.equal(cashPlan(balance,null,held).availableKrw,0);
  const proposal={balance,sectorOf:s=>s==='000001'?'A':'B',price:600000};
  assert.deepEqual(check(proposal),[]);
  assert.match(check({...proposal,reserveCash:true,cashPercent:50}).join(),/현금 목표/);
  assert.deepEqual(check({...proposal,reserveCash:true,cashPercent:5}),[]);
});

test('Astra 익명 종목 번호가 바뀐 응답은 거부한다',async()=>{
  const bad=fakeCodex({answer:{decisions:decisions.map(d=>({...d,id:1-d.id}))}});
  await assert.rejects(astraReview(rows,{spawnImpl:bad.spawnImpl}),/식별자/);
});
test('신규 매수 검토는 일봉이 없을 때만 보류하며 매도나 매수를 새로 만들지 않는다',()=>{
  const row={trend5:10,trend20:50,vol5Bps:100,vol20Bps:200,newsCount:0};
  const buy={action:'buy',reason:'상승'};
  assert.equal(reviewDecision(row,buy),buy);
  for(const change of [{trend5:-1},{trend20:0},{conflict:true},{highRisk:1},{vol5Bps:300},{newsCount:null},{trend5:null},{historyGap:true}]){
    assert.equal(reviewDecision({...row,...change},buy).action,change.trend5===null||change.historyGap?'hold':'buy');
    for(const action of ['sell','hold'])assert.equal(reviewDecision({...row,...change},{action}).action,action);
  }
  assert.equal(volatilityBps([{close:10}],5),undefined);
  assert.equal(volatilityBps(Array(6).fill({close:10}),5),0);
  assert.equal(volatilityBps([100,110,99].map(close=>({close})),2),1414);
});

test('약세 종목도 Astra가 사기로 하면 주의를 남기고 제안하며 승인 없이는 보내지 않는다', async t => {
  const ctx = await setup(t, {patch: (_, kis) => ({dailyBars: kis.dailyBars})});
  assert.equal(ctx.snap().circuit.state, 'idle');
  await ctx.run('analyze');
  const snap = ctx.snap(), weak = snap.circuit.rows.find(r => r.symbol === '000660');
  assert.equal(snap.circuit.state, 'ok');
  assert.equal(snap.circuit.at, snap.analysis.at);
  assert.equal(snap.circuit.paper, false);
  assert.equal(weak.modelAction, 'buy');
  assert.equal(weak.action, 'buy');
  assert.ok(weak.trend5 < 0);
  assert.equal(weak.checks[0].state, 'warn');
  assert.equal(snap.judgements.find(j => j.symbol === weak.symbol).action, 'buy');
  assert.equal(snap.proposals.find(p => p.symbol === weak.symbol).side, 'buy');
  assert.equal(snap.forward.pending, 1);
  await ctx.run('analyze');
  assert.equal(ctx.snap().forward.pending, 1, '하루 같은 매수 신호는 한 번만 기록한다');
  assert.equal(ctx.kis.posts, 0);
});

test('종목마다 빠진 일봉을 과거 값으로 메우지 않고 일치하는 완료 기간만 보낸다',async t=>{
  const ctx=await setup(t);
  const daily=ctx.client.dailyBars;
  let gap=4, noTrades=false;
  ctx.client.dailyBars=async (symbol,n)=>{
    const list=await daily(symbol,n);
    if (symbol==='000660' && gap) {
      if (noTrades) Object.assign(list.at(-gap),{volume:0,open:0});
      else list.splice(-gap,1);
    }
    return list;
  };
  const judge=async()=>{
    await ctx.run('analyze');
    const rows=ctx.astra.calls.at(-1), snap=ctx.snap();
    const i=snap.circuit.rows.findIndex(r=>r.symbol==='000660');
    assert.ok(i>=0);
    assert.ok(Number.isSafeInteger(rows[0].trend20),'다른 종목의 일봉은 정상');
    assert.equal(ctx.kis.posts,0);
    return {input:rows[i],result:snap.circuit.rows[i],proposal:orderFor(snap)};
  };
  let round=await judge();
  assert.equal(round.input.historyGap,true);
  assert.equal(round.input.trend5,undefined);
  assert.equal(round.input.vol20Bps,undefined);
  assert.equal(round.input.monthBps,undefined);
  assert.equal(round.result.modelAction,'buy');
  assert.equal(round.result.action,'hold');
  assert.match(round.result.reason,/일봉.*누락/);
  assert.equal(round.proposal,undefined);
  assert.equal(JSON.parse(buildPrompt([round.input]).split('\n').at(-1))[0].historyGap,true);
  gap=12;
  round=await judge();
  assert.ok(round.input.trend5>0);
  assert.ok(Number.isSafeInteger(round.input.vol5Bps));
  assert.equal(round.input.trend20,undefined);
  assert.equal(round.result.action,'hold');
  gap=35;
  round=await judge();
  assert.ok(round.input.trend20>0);
  assert.equal(round.input.trend60,undefined);
  assert.equal(round.proposal.symbol,'000660');
  noTrades=true; gap=1;
  round=await judge();
  assert.equal(round.input.historyGap,true);
  assert.equal(round.result.action,'hold');
  assert.equal(round.proposal,undefined);
  gap=0;
  round=await judge();
  assert.ok(round.input.trend60>0);
  assert.equal(round.result.action,'buy');
  assert.equal(round.proposal.symbol,'000660');
});

test('주말·확인 휴장일의 추가 봉이 판단과 사후 점검의 보유 기간을 바꾸지 않는다',async t=>{
  for(const [day,closed,exit] of [['2026-12-14','2026-12-19','2026-12-23'],['2026-12-18','2026-12-25','2026-12-30']]){
    for(const target of ['000660','005930']){
      const ctx=await setup(t,{start:day+'T11:00:00'});
      const daily=ctx.client.dailyBars;
      await propose(ctx);
      assert.equal(ctx.snap().forward.pending,1);
      ctx.advance(Date.parse(exit)-Date.parse(day));
      ctx.client.dailyBars=async(s,n)=>{
        const list=await daily(s,n);
        if(s===target) list.splice(list.findIndex(b=>b.date>closed),0,
          {date:closed,open:1,close:1,low:1,high:1,volume:123});
        return list;
      };
      const bars=(await daily('000660',62)).filter(b=>b.date>day);
      const first=bars[0].open,last=bars[5].open;
      const paid=first+2*Math.ceil(first/1000),received=last-Math.ceil(3*last/1000)-Math.ceil(last/1000);
      await ctx.run('analyze');
      const snap=ctx.snap();
      assert.equal(snap.forward.groups.all.samples,1);
      assert.equal(snap.forward.groups.all.meanBps,Math.round((received/paid-1)*10000));
      assert.equal(snap.circuit.rows.find(r=>r.symbol==='000660').action,'buy');
      assert.ok(!snap.watch.some(q=>q.bars.some(b=>b.date===closed)));
      assert.equal(ctx.kis.posts,0);
    }
  }
});

test('직전 회차에 확인한 거래일은 전 종목에서 빠져도 건너뛰지 않는다',async t=>{
  const ctx=await setup(t);
  await propose(ctx);
  const daily=ctx.client.dailyBars;
  ctx.advance(86400000);
  ctx.client.dailyBars=async (symbol,n)=>(await daily(symbol,n)).slice(0,-1);
  await ctx.run('analyze');
  const snap=ctx.snap();
  assert.ok(ctx.astra.calls.at(-1).every(r=>r.historyGap && r.trend20===undefined));
  assert.equal(snap.circuit.rows.find(r=>r.symbol==='000660').action,'hold');
  assert.equal(snap.proposals.length,0);
  assert.equal(ctx.kis.posts,0);
});

test('0~60bp 상승은 비용 주의에 표시하되 기존 제안에 대한 승인권을 바꾸지 않는다', async t => {
  const ctx = await setup(t, {patch: client => {
    const getBars = client.dailyBars;
    return {dailyBars: async (symbol, n) => {
      const list = await getBars(symbol, n);
      if (symbol === '000660') for (let i = 0; i < list.length; i++) {
        const close = 182000 - (list.length - 1 - i) * 100;
        Object.assign(list[i], {open: close, close, high: close, low: close});
      }
      return list;
    }};
  }});
  const p = await propose(ctx);
  const row = ctx.snap().circuit.rows.find(r => r.symbol === p.symbol);
  assert.ok(row.trend5 > 0 && row.trend5 < 60);
  assert.equal(row.checks[1].state, 'warn');
  assert.equal(row.action, 'buy');
  assert.equal(p.review.costWarning, row.checks[1].detail);
  assert.equal(ctx.snap().daily.ready, false);
  assert.equal(ctx.snap().daily.active, false);
  assert.equal(ctx.kis.posts, 0);
});

test('진행 중·실패한 회차에 직전 회로도가 노출되지 않고 실패 후 이전 단건 승인 불가', async t => {
  let rejectNext, entered;
  const waiting = new Promise(done => { entered = done; });
  const inner = fakeAstra();
  const ctx = await setup(t, {astra: rows => {
    if (!inner.calls.length) return inner(rows);
    return new Promise((resolve, reject) => { rejectNext = reject; entered(); });
  }});
  const p = await propose(ctx);
  const run = ctx.run('analyze');
  await waiting;
  assert.equal(ctx.snap().circuit.state, 'running');
  assert.deepEqual(ctx.snap().circuit.rows, []);
  rejectNext(Error('가상 분석 실패'));
  await assert.rejects(run, code('astra'));
  const snap = ctx.snap();
  assert.equal(snap.circuit.state, 'error');
  assert.deepEqual(snap.circuit.rows, []);
  assert.equal(snap.batch, null);
  assert.deepEqual(snap.proposals, []);
  await assert.rejects(ctx.run('approve.options', {id: p.id}), code('proposal'));
  assert.equal(ctx.kis.posts, 0);
});

test('참고 판단과 모의 전용 분석은 장중 AI 사후 평가에 추가하지 않는다', async t => {
  const ctx = await setup(t, {start: '2026-12-28T07:45:00'});
  await ctx.run('analyze');
  assert.equal(ctx.snap().circuit.reference, true);
  assert.equal(ctx.snap().forward.pending, 0);
  ctx.advance(135 * 60000);
  await ctx.run('auto', {prepare: false, paper: true});
  await ctx.engine.tick();
  const snap = ctx.snap();
  assert.equal(snap.circuit.paper, true);
  assert.equal(snap.forward.pending, 0);
  assert.deepEqual(snap.proposals, []);
  assert.equal(snap.batch, null);
  assert.equal(ctx.kis.posts, 0);
});

test('모의 전용 분석은 자료 수집부터 이전 주문을 분리하고 시세가 전부 누락되면 자동으로 재사용하지 않는다', async t => {
  const ctx = await setup(t);
  const p = await propose(ctx);
  const {promise: waiting, resolve: entered} = Promise.withResolvers();
  const {promise: pending, resolve: release} = Promise.withResolvers();
  ctx.client.dailyBars = async () => { entered(); await pending; throw Error('가상 일봉 단절'); };
  await ctx.run('auto', {prepare:false, paper:true});
  const ticking = ctx.engine.tick();
  await waiting;
  assert.equal(ctx.snap().circuit.state, 'running');
  assert.deepEqual(ctx.snap().proposals, []);
  await assert.rejects(ctx.run('approve.options', {id:p.id}), code('proposal'));
  await assert.rejects(ctx.run('analyze'), code('busy'));
  release();
  await ticking;
  assert.equal(ctx.snap().circuit.state, 'error');
  assert.deepEqual(ctx.snap().circuit.rows, []);
  assert.equal(ctx.snap().paper.fills.length, 0);
  assert.equal(ctx.astra.calls.length, 1);
  assert.equal(ctx.kis.posts, 0);
});

test('모의 일봉·체결가 대기 중 정지 후 즉시 재개하면 중단 전 결과로 체결하지 않는다', async t => {
  for (const point of ['bars','quote']) {
    const ctx = await setup(t);
    const {promise: waiting, resolve: entered} = Promise.withResolvers();
    const {promise: pending, resolve: release} = Promise.withResolvers();
    const method = point === 'bars' ? 'dailyBars' : 'quote', get = ctx.client[method];
    let hits = 0;
    ctx.client[method] = async (...args) => {
      if (point === 'bars' || ctx.astra.calls.length) {
        hits++;
        entered();
        await pending;
      }
      return get(...args);
    };
    await ctx.run('auto', {prepare:false, paper:true});
    const tick = ctx.engine.tick();
    await waiting;
    await ctx.run('stop');
    await ctx.run('resume.options');
    await ctx.run('resume.verify', {response:passkey});
    release();
    await tick;
    assert.equal(hits, 1);
    assert.equal(ctx.astra.calls.length, point === 'bars' ? 0 : 1);
    assert.equal(ctx.snap().paper.fills.length, 0);
    assert.equal(ctx.snap().forward.pending, 0);
    assert.equal(ctx.kis.posts, 0);
  }
});

test('모의 판단 도중 거래 구간이나 모의 설정이 바뀌면 체결 없이 종료한다', async t => {
  for (const action of ['close','disable']) {
    const inner = fakeAstra();
    const ctx = await setup(t, {start:'2026-12-28T15:19:00', astra:async rows => {
      if (action === 'close') ctx.advance(60000);
      else await ctx.run('auto', {paper:false});
      return inner(rows);
    }});
    await ctx.run('auto', {prepare:false, paper:true});
    await ctx.engine.tick();
    assert.equal(inner.calls.length, 1);
    assert.equal(ctx.snap().circuit.state, 'idle');
    assert.equal(ctx.snap().paper.fills.length, 0);
    assert.equal(ctx.kis.posts, 0);
  }
});

for (const prepare of [false,true]) {
  const mode = prepare ? '준비 병행' : '모의 단독';
  test(mode + ' — 운용을 껐다가 다시 켜도 중단 전 회차를 가상 체결하지 않는다', async t => {
    const inner = fakeAstra();
    let first = true;
    const ctx = await setup(t, {astra:async rows => {
      if (first) {
        first = false;
        await ctx.run('auto', {paper:false});
        await ctx.run('auto', {paper:true});
      }
      return inner(rows);
    }});
    await ctx.run('auto', {prepare, paper:true});
    await ctx.engine.tick();
    assert.equal(ctx.snap().paper.fills.length, 0);
    ctx.advance(900000);
    await ctx.engine.tick();
    assert.equal(ctx.snap().paper.fills.length, 1);
    assert.equal(ctx.kis.posts, 0);
  });

  test(mode + ' — 개별 시세는 유효해도 전체 검토 시각이 5분을 넘으면 체결 금지', async t => {
    const ctx = await setup(t, {astra:fakeAstra({buy:Array.from({length:12},(_,i) => i)})});
    const quote = ctx.client.quote;
    ctx.client.quote = async symbol => {
      if (ctx.astra.calls.length) ctx.advance(45000);
      return quote(symbol);
    };
    await ctx.run('auto', {prepare, paper:true});
    await ctx.engine.tick();
    assert.ok(ctx.time.now >= at('2026-12-28T10:05:00'));
    assert.equal(ctx.snap().paper.fills.length, 0);
    assert.equal(ctx.kis.posts, 0);
  });

  test(mode + ' — 모의 체결가를 기다리는 동안 정지 파일이 생기면 타이머보다 먼저 확인한다', async t => {
    const ctx = await setup(t);
    const quote = ctx.client.quote;
    let raised = false;
    ctx.client.quote = async symbol => {
      if (!raised && ctx.astra.calls.length && symbol === '000660') {
        raised = true;
        await writeFile(join(ctx.folder, 'KIS.STOP'), '');
      }
      return quote(symbol);
    };
    await ctx.run('auto', {prepare, paper:true});
    await ctx.engine.tick();
    assert.equal(raised, true);
    assert.equal(ctx.snap().paper.fills.length, 0);
    assert.equal(ctx.snap().batch, null);
    assert.equal(ctx.kis.posts, 0);
  });

  test(mode + ' — 모의 저장 실패를 체결로 표시하지 않고 이전 잔고를 유지한다', async t => {
    const ctx = await setup(t);
    // 실제 사용자 폴더와 분리된 시험용 경로만 사용한다.
    await mkdir(join(ctx.root, 'paper.json'));
    await ctx.run('auto', {prepare, paper:true});
    await ctx.engine.tick();
    const snap = ctx.snap();
    assert.equal(snap.paper.fills.length, 0);
    assert.equal(snap.paper.cashKrw, LIMITS.capitalKrw);
    assert.equal(snap.paper.unavailable, false);
    assert.match(snap.paper.error, /저장/);
    assert.ok(!snap.events.some(e => e.message.includes('가상계좌 모의 체결')));
    assert.equal(ctx.kis.posts, 0);
    await rmdir(join(ctx.root, 'paper.json'));
    ctx.advance(900000);
    await ctx.engine.tick();
    assert.equal(ctx.snap().paper.error, null);
    assert.equal(ctx.snap().paper.fills.length, 1);
    const saved = JSON.parse(await readFile(join(ctx.root, 'paper.json'), 'utf8'));
    assert.equal(saved.cash, ctx.snap().paper.cashKrw);
  });
}

test('정기 준비 중 껐다가 재개하면 이전 회차를 승인 후보로 내놓지 않는다', async t => {
  const inner = fakeAstra();
  const ctx = await setup(t, {astra:async rows => {
    await ctx.run('auto', {prepare:false});
    await ctx.run('auto', {prepare:true});
    return inner(rows);
  }});
  await ctx.run('auto', {prepare:true, paper:false});
  await ctx.engine.tick();
  assert.deepEqual(ctx.snap().proposals, []);
  assert.equal(ctx.snap().batch, null);
  assert.equal(ctx.kis.posts, 0);
});

test('모의 체결 1천 건을 넘긴 뒤에도 새 체결 알림과 누적 원장, 재시작 잔고가 일치한다', async t => {
  const home = await mkdtemp(join(tmpdir(),'stock-paper-wrap-'));
  t.after(() => rm(home,{recursive:true,force:true,maxRetries:10}));
  await mkdir(join(home,'state'));
  const file = join(home,'state','paper.json'), old = newPaper();
  for (let i=0; i<1000; i++) {
    const day = new Date(Date.UTC(2023,0,2+i)).toISOString().slice(0,10);
    old.fills.push({at:day+'T01:00:00Z', day, symbol:'123456', name:'자료', shares:1,price:10000,
      side:i%2?'sell':'buy',feeKrw:i%2?30:10,slippageKrw:10,...(i%2 ? {realizedKrw:0} : {})});
  }
  old.day = old.fills.at(-1).day;
  old.cash -= 30000;
  old.lastKrw = old.cash;
  old.equity.push({at:old.fills.at(-1).at,totalKrw:old.cash});
  await writeFile(file,JSON.stringify(old));
  const ctx = await setup(t,{dirs:home});
  await ctx.run('auto',{paper:true,prepare:false});
  await ctx.engine.tick();
  const snap = ctx.snap();
  assert.equal(snap.paper.error,null);
  assert.equal(snap.paper.fills[0].symbol,'000660');
  assert.equal(snap.events.filter(e=>e.message==='가상계좌 모의 체결 1건').length,1);
  const full = JSON.parse(await readFile(file,'utf8'));
  assert.equal(full.fills.length,1000);
  assert.equal(full.archived.cumulative.realizedKrw,-20);
  await ctx.engine.close();
  const next = await setup(t,{dirs:home});
  assert.equal(next.snap().paper.cashKrw,snap.paper.cashKrw);
  assert.deepEqual(next.snap().paper.fills,snap.paper.fills);
  assert.equal(next.snap().paper.unavailable,false);
  await next.engine.close();
});

test('기존 모의 저장 자료에 오류가 있으면 기본 잔고로 바꿔 쓰지 않는다', async t => {
  for (const raw of ['{', '{"version":1,"positions":{},"fills":[]}', JSON.stringify({...newPaper(),cash:-10})]) {
    const home = await mkdtemp(join(tmpdir(), 'stock-paper-read-'));
    t.after(() => rm(home, {recursive:true,force:true,maxRetries:10}));
    await mkdir(join(home,'state'));
    const file = join(home,'state','paper.json');
    await writeFile(file,raw);
    const ctx = await setup(t,{dirs:home});
    assert.equal(ctx.snap().paper.unavailable,true);
    assert.match(ctx.snap().paper.error,/원장/);
    await ctx.run('auto',{paper:true,prepare:false});
    await ctx.engine.tick();
    assert.equal(ctx.astra.calls.length,0);
    assert.equal(ctx.kis.posts,0);
    assert.equal(await readFile(file,'utf8'),raw);
    await ctx.engine.close();
  }
});

test('가상 계좌도 정지·VI 종목을 정상 가격에 매도했다고 기록하지 않는다', async t => {
  const ctx = await setup(t, {astra:fakeAstra({buy:[1], sell:[1]})});
  await ctx.run('auto', {prepare:false, paper:true});
  await ctx.engine.tick();
  assert.equal(ctx.snap().paper.fills.length, 1);
  ctx.advance(86400000);
  const quote = ctx.client.quote;
  for (const flag of ['halted','vi']) {
    ctx.client.quote = async symbol => ({...await quote(symbol), [flag]: symbol === '000660'});
    await ctx.engine.tick();
    assert.equal(ctx.snap().paper.fills.length, 1);
    assert.equal(ctx.snap().circuit.rows.find(r => r.symbol === '000660').action, 'sell');
    ctx.advance(900000);
  }
  ctx.client.quote = quote;
  await ctx.engine.tick();
  assert.equal(ctx.snap().paper.fills.length, 2);
  assert.equal(ctx.kis.posts, 0);
});

async function withLiveTick(t) {
  let publish;
  const ctx = await setup(t, {patch: () => ({stream(symbols, handlers) {
    handlers.onStatus('open');
    publish = handlers.onTick;
    return {update() {}, close() {}};
  }})});
  await ctx.engine.start();
  await ctx.run('refresh');
  const tick = fields => publish({symbol: '000660', price: 182500, halted: false, volume: 1200000,
    tradeDay: '2026-12-28', tradeTime: '10:00:00', ...fields});
  return {...ctx, tick};
}

for (const [label, interrupt, expected] of [
  ['정상 체결', (tick, q) => { tick(); return q; }, 182500],
  ['정지 신호 및 뒤이은 체결', (tick, q) => { tick({halted: true}); tick(); return q; }, null],
  ['조회 응답 VI', (tick, q) => { tick(); return {...q, vi: true}; }, null],
  ['거래량 미확인', (tick, q) => ({...q, volume: 0}), null],
  ['수신 시각이 미래인 시세', (tick, q) => ({...q, at: new Date(Date.parse(q.at) + 3000).toISOString()}), null],
]) {
  test('모의 최종 시세 조회 중 ' + label + ' — 이전 가격·상태로 체결하지 않는다', async t => {
    const ctx = await withLiveTick(t);
    const quote = ctx.client.quote;
    let hits = 0;
    ctx.client.quote = async symbol => {
      const q = await quote(symbol);
      if (symbol !== '000660' || !ctx.astra.calls.length) return q;
      hits++;
      return interrupt(ctx.tick, q);
    };
    await ctx.run('auto', {prepare:false, paper:true});
    await ctx.engine.tick();
    assert.equal(hits, 1);
    assert.equal(ctx.snap().paper.fills[0]?.price ?? null, expected);
    assert.equal(ctx.kis.posts, 0);
  });
}

for (const [label, change] of [['거래 정지', {halted: true}], ['지정가에서 1% 이탈', {price: 186000}]]) {
  test('인증 후 주문 가능 금액을 확인하는 동안 ' + label + ' 신호가 오면 전송하지 않는다', async t => {
    const ctx = await withLiveTick(t);
    const p = await propose(ctx);
    const {ticket} = await approve(ctx, p.id);
    const buyable = ctx.client.buyable;
    ctx.client.buyable = async (...args) => {
      const result = await buyable(...args);
      ctx.tick(change);
      return result;
    };
    await assert.rejects(ctx.run('go', {id:p.id, ticket}), code('blocked'));
    assert.equal(ctx.kis.posts, 0);
    assert.equal(ctx.snap().orders.some(o => o.status === 'unconfirmed'), false);
  });
}

test('거래 정지가 해제되어도 정지 전 제안은 막고 새 분석으로만 교체한다', async t => {
  const ctx = await withLiveTick(t);
  const p = await propose(ctx);
  ctx.tick({halted: true});
  assert.equal(orderFor(ctx.snap()).status, 'blocked');
  await ctx.run('refresh');
  assert.equal(orderFor(ctx.snap()).status, 'blocked');
  await assert.rejects(ctx.run('approve.options', {id:p.id}));
  ctx.advance(1000);
  await ctx.run('analyze');
  assert.equal(orderFor(ctx.snap()).status, 'ready');
  assert.equal(ctx.kis.posts, 0);
});

test('시세 수리기는 중복·지연 체결과 폴링을 복구 증거로 오인하지 않고 정지 중 작동하지 않는다', async t => {
  let handlers, renewed = 0;
  const ctx = await setup(t, {patch: () => ({stream(symbols, h) {
    handlers = h;
    h.onStatus('open');
    return {renew() { renewed++; return true; }, update() {}, close() {}};
  }})});
  await ctx.engine.start();
  await ctx.run('refresh');
  const tick = (tradeTime, change = {}) => handlers.onTick({
    symbol: '005930', price: 71000, halted: false, volume: 200,
    tradeDay: '2026-12-28', tradeTime, ...change
  });
  tick('10:00:00');
  await ctx.engine.tick();
  assert.equal(ctx.snap().repair.state, 'healthy');
  ctx.advance(60000);
  await ctx.engine.tick();
  assert.equal(renewed, 1);
  assert.equal(ctx.snap().repair.state, 'verifying');
  ctx.advance(2000);
  tick('10:00:00');
  tick('10:01:02', {symbol: '999999'});
  tick('10:01:02', {halted: true});
  tick('10:01:02', {volume: 0});
  await ctx.engine.tick();
  assert.equal(ctx.snap().repair.state, 'verifying');
  tick('10:01:02');
  await ctx.engine.tick();
  assert.equal(ctx.snap().repair.state, 'recovered');
  const recoveredAt = ctx.snap().repair.recoveredAt;
  ctx.advance(12000);
  tick('10:01:02');
  await ctx.engine.tick();
  assert.equal(ctx.snap().repair.recoveredAt, recoveredAt);
  await ctx.run('stop');
  ctx.advance(150000);
  await ctx.engine.tick();
  assert.equal(ctx.snap().repair.code, 'stopped');
  assert.equal(ctx.snap().stop.active, true);
  assert.equal(renewed, 1);
  assert.equal(ctx.kis.posts, 0);
});

test('수리기사 이력은 재구독 후 첫 수신과 60초 안정화 완료를 구분한다', async t => {
  let handlers;
  const ctx = await setup(t, {patch: () => ({stream(symbols, h) {
    handlers = h;
    h.onStatus('open');
    return {renew: () => true, update() {}, close() {}};
  }})});
  await ctx.engine.start();
  await ctx.run('refresh');
  const receive = async seconds => {
    ctx.advance(seconds * 1000);
    handlers.onTick({symbol: '005930', price: 71000, halted: false, volume: 200,
      tradeDay: '2026-12-28', tradeTime: new Date(ctx.time.now + 9 * 3600000).toISOString().slice(11, 19)});
    await ctx.engine.tick();
  };
  const repairs = () => ctx.snap().events.filter(e => e.stage === 'quotes' && e.message.includes('수리기사'));
  await receive(0);
  assert.equal(repairs().length, 0);
  ctx.advance(60000);
  await ctx.engine.tick();
  assert.equal(ctx.snap().repair.state, 'verifying');
  await receive(1);
  assert.equal(ctx.snap().repair.state, 'recovered');
  assert.equal(repairs()[0].level, 'info');
  for (const gap of [15,15,15,14]) await receive(gap);
  assert.ok(!repairs().some(e => e.level === 'ok'));
  await receive(1);
  assert.equal(ctx.snap().repair.state, 'healthy');
  await receive(1);
  assert.equal(repairs().filter(e => e.level === 'ok').length, 1);
  assert.match(repairs()[0].message, /1분.*안정/);
  assert.equal(ctx.kis.posts, 0);
});

test('정지 이후 뒤늦은 매수 응답을 무시하고 해제 후 새 회차만 허용한다', async t => {
  let release, entered, signal;
  const waiting = new Promise(done => { entered = done; });
  const judge = fakeAstra();
  const ctx = await setup(t, {astra: async (rows, options) => {
    if (!signal) {
      signal = options.signal;
      await new Promise(done => { release = done; entered(); });
    }
    return judge(rows);
  }});
  const active = ctx.run('analyze');
  await waiting;
  await ctx.run('stop');
  assert.equal(signal.aborted, true);
  await ctx.run('resume.options');
  await ctx.run('resume.verify', {response: passkey});
  release();
  await assert.rejects(active, /중단/);
  assert.deepEqual(ctx.snap().proposals, []);
  assert.equal(ctx.snap().forward.pending, 0);
  await ctx.run('analyze');
  assert.equal(ctx.snap().proposals[0].status, 'ready');
  assert.equal(ctx.kis.posts, 0);
});

test('시계 역행이나 5분 이상 늦은 모델 응답으로 새 제안을 만들지 않는다', async t => {
  let offset = -1;
  const judge = fakeAstra();
  const ctx = await setup(t, {astra: async rows => { ctx.advance(offset); return judge(rows); }});
  for (offset of [-1, 300000, 999999]) {
    await assert.rejects(ctx.run('analyze'), /시각/);
    assert.deepEqual(ctx.snap().proposals, []);
    assert.equal(ctx.snap().batch, null);
    assert.equal(ctx.snap().forward.pending, 0);
  }
  assert.equal(ctx.kis.posts, 0);
});

test('연구 자료는 일치한 5일 수급과 하루 안의 본문 요약만 사용하며 재조회에 원문을 남기지 않는다',async t=>{
  const symbol='005930';
  const ctx=await setup(t,{start:'2026-12-29T10:00:00'});
  await ctx.run('refresh');
  const recent=await ctx.kis.dailyBars(symbol,6);
  let calls=0;
  ctx.client.investors=async()=>{
    if(++calls===1)throw Error('가상 수급 조회 실패');
    return recent.filter((b,i)=>i!==(calls===2?3:0)).map(b=>({stck_bsop_date:b.date.replaceAll('-',''),
      frgn_ntby_qty:'-8',orgn_ntby_qty:'-3'}));
  };
  const file=join(ctx.folder,'research-texts.json');
  const d={kind:'filing',symbol,publishedAt:'2026-12-29T09:00:00+09:00',
    body:'정정 공시. <p>가상자료ABC에 관하여 유상증자 계획을 발표했습니다.</p>'};
  await writeFile(file,'\uFEFF'+JSON.stringify([d,d,{...d,kind:'news',publishedAt:'2026-12-29T10:00:01+09:00'},
    {...d,body:'확정되지 않은 과거 보도입니다. 공급계약 체결 확인.',publishedAt:'2026-12-28T10:00:00+09:00'},
    {...d,publishedAt:{toString:null}}, {...d,symbol:'000660'}]),'utf8');
  const report=()=>ctx.run('research',{symbol});
  for(let i=0;i<2;i++){
    const missing=await report();
    assert.equal(missing.flow,null);
    assert.match(missing.comparison.reasons.join(),/수급 미확인/);
    assert.equal(JSON.stringify(missing).includes('가상 수급 조회 실패'),false);
  }
  const ok=await report();
  assert.deepEqual(ok.flow,{date:'2026-12-28',foreign:-40,institution:-15});
  assert.deepEqual(ok.documents,{news:0,filing:1,positive:0,uncertain:0,risk:1,correction:1});
  assert.match(ok.comparison.reasons.join(),/동반 순매도/);
  assert.match(ok.comparison.reasons.join(),/위험·정정/);
  assert.equal(JSON.stringify(ok).includes('가상자료ABC'),false);
  for(const malformed of ['{}','[',' '.repeat(4000001)]){
    await writeFile(file,malformed,'utf8');
    const next=await report();
    assert.equal(next.documents,null);
    assert.deepEqual(next.flow,ok.flow);
    assert.match(next.comparison.reasons.join(),/본문 미확인/);
  }
  assert.equal(calls,3);
  assert.equal(ctx.astra.calls.length,0);
  assert.equal(ctx.kis.posts,0);
});

test('차트 분봉은 감시 종목 한 번만 요청하며 대기 중 중복·승인 중 요청을 거부한다',async t=>{
  const ctx=await setup(t);
  const p=await propose(ctx);
  await assert.rejects(ctx.run('intraday',{symbol:'999999'}),code('input'));
  let entered,release;
  const pending=new Promise(done=>{release=done;});
  const ready=new Promise(done=>{entered=done;});
  ctx.client.minuteBars=async(...args)=>{entered();await pending;return flatMinutes(...args);};
  ctx.advance(60000);
  const open=ctx.run('intraday',{symbol:p.symbol});
  await ready;
  await assert.rejects(ctx.run('intraday',{symbol:p.symbol}),code('busy'));
  release();
  const chart=await open;
  assert.equal(chart.day,'2026-12-28');
  assert.equal(chart.study.minuteReady,true);
  assert.equal(chart.frames['1'].length,31,'이전 회차의 완료 봉 1개와 현재 조회 30개를 합친다');
  assert.equal(chart.frames['1'].at(-1).live,true);
  await ctx.run('refresh');
  await ctx.run('approve.options',{id:p.id});
  await assert.rejects(ctx.run('intraday',{symbol:p.symbol}),code('busy'));
  assert.equal(ctx.kis.posts,0);
});

test('연구 화면은 기존 12개 일봉만 한 번 읽고 별도 스레드의 252일 비교를 재사용한다', async t => {
  const queried = [];
  const ctx = await setup(t, {start: '2026-12-29T10:00:00', patch: (_, kis) => ({
    dailyBars(symbol, n) {
      if (n === 400) queried.push(symbol);
      return kis.dailyBars(symbol, n);
    }
  })});
  await ctx.run('refresh');
  assert.deepEqual(queried, []);
  const report = await ctx.run('research', {symbol: '005930'});
  assert.equal(report.portfolioStudy.status, 'ok');
  assert.equal(report.portfolioStudy.symbols, 12);
  assert.equal(report.portfolioStudy.sessions, 252);
  assert.equal(report.portfolioStudy.last, '2026-12-28');
  assert.equal(report.portfolioStudy.last, report.study.last);
  assert.equal(report.portfolioStudy.rows.length, 6);
  assert.equal(report.portfolioStudy.costBps, 60);
  const second = await ctx.run('research', {symbol: '000660'});
  assert.deepEqual(second.portfolioStudy, report.portfolioStudy);
  assert.deepEqual(queried, fakeStocks.map(s => s.symbol));
  assert.equal(ctx.astra.calls.length, 0);
  assert.deepEqual(ctx.snap().proposals, []);
  assert.equal(ctx.kis.posts, 0);
});

test('연구 표본은 새 날짜의 종목 목록 갱신 전과 실패 중에는 보류하고 정상 갱신 뒤 새 목록을 쓴다', async t => {
  let list=fakeStocks;
  const calls=[];
  const ctx=await setup(t,{universe:async()=>{
    if (!list) throw Error('조회 실패');
    return list;
  },patch:(_,kis)=>({dailyBars:(s,n)=>{
    if(n===400) calls.push(s);
    return kis.dailyBars(s,n);
  }})});
  const research=()=>ctx.run('research',{symbol:'005930'});
  await ctx.run('refresh');
  assert.equal((await research()).portfolioStudy.symbols,12);
  assert.equal(ctx.snap().watchDay,'2026-12-28');
  assert.equal(ctx.snap().watchCount,12);
  ctx.advance(86400000);
  list=null;
  await assert.rejects(research(),code('data'));
  await ctx.run('refresh');
  assert.match(ctx.snap().connection.error,/종목 목록/);
  await assert.rejects(research(),code('data'));
  await assert.rejects(ctx.run('analyze'),/종목 목록/);
  assert.equal(calls.length,12);
  ctx.advance(60000);
  list=fakeStocks.slice(0,10);
  await ctx.run('refresh');
  const result=await research();
  assert.equal(result.portfolioStudy.symbols,10);
  assert.equal(ctx.snap().watchDay,'2026-12-29');
  assert.equal(ctx.snap().watchCount,10);
  assert.deepEqual(ctx.snap().watch.slice(0,10).map(r=>r.symbol),list.map(r=>r.symbol));
  assert.equal(ctx.snap().watch.at(-1).symbol,'035720','포함된 별도 보유분은 비교 표본에서 제외한다');
  assert.equal(result.portfolioStudy.last,'2026-12-28');
  assert.deepEqual(calls.slice(12),list.map(s=>s.symbol));
  assert.equal(ctx.astra.calls.length,0);
  assert.equal(ctx.kis.posts,0);
});

test('다음 날 갱신이 먼저 끝나면 과거 목록이 새 감시 종목과 연구를 덮지 않는다', async t=>{
  const {promise:waiting,resolve:entered}=Promise.withResolvers();
  const {promise:pending,resolve:release}=Promise.withResolvers();
  let calls=0;
  const ctx=await setup(t,{universe:async()=>{
    if (++calls===1) { entered(); await pending; return fakeStocks; }
    return fakeStocks.slice(0,10);
  }});
  const first=ctx.run('refresh');
  await waiting;
  ctx.advance(86400000);
  await ctx.run('refresh');
  release();
  await first;
  const result=await ctx.run('research',{symbol:'005930'});
  assert.equal(calls,2);
  assert.equal(result.portfolioStudy.symbols,10);
  assert.equal(ctx.kis.posts,0);
});

test('잘못된 연구 일봉은 캐시에 남지 않고 다음 명시적 재조회 때만 다시 읽는다',async t=>{
  const calls=[];
  const ctx=await setup(t,{patch:(_,kis)=>({async dailyBars(s,n){
    const rows=await kis.dailyBars(s,n);
    if(n===400) {
      calls.push(s);
      if(calls.length===1)rows[5].date='2026-02-29';
    }
    return rows;
  }})});
  await ctx.run('refresh');
  const research=()=>ctx.run('research',{symbol:'005930'});
  await assert.rejects(research(),code('data'));
  assert.equal(calls.length,1);
  assert.equal((await research()).portfolioStudy.status,'ok');
  assert.deepEqual(calls,['005930',...fakeStocks.map(s=>s.symbol)]);
  assert.equal(ctx.kis.posts,0);
});

test('연구 중단 직후 정지를 해제해도 늦게 도착한 일봉을 쓰지 않는다', async t => {
  const {promise: waiting, resolve: entered} = Promise.withResolvers();
  const {promise: pending, resolve: release} = Promise.withResolvers();
  const queried = [];
  const ctx = await setup(t, {patch: (_, kis) => ({
    async dailyBars(symbol, n) {
      if (n === 400) {
        queried.push(symbol);
        if (queried.length === 1) { entered(); await pending; }
      }
      return kis.dailyBars(symbol, n);
    }
  })});
  await ctx.run('refresh');
  const research = () => ctx.run('research', {symbol:'005930'});
  const attempt = research();
  await waiting;
  await assert.rejects(research(), code('busy'));
  await ctx.run('stop');
  await ctx.run('resume.options');
  await ctx.run('resume.verify', {response: passkey});
  release();
  await assert.rejects(attempt, code('busy'));
  assert.deepEqual(queried, ['005930']);
  assert.equal((await research()).portfolioStudy.status, 'ok');
  assert.deepEqual(queried, ['005930', ...fakeStocks.map(s => s.symbol)]);
  assert.equal(ctx.kis.posts, 0);
});

test('장중 초안은 엔진을 다시 열어도 하루 한 번만 사후 평가하고 결과를 승인 목록에 쓰지 않는다', async t => {
  const home = await mkdtemp(join(tmpdir(), 'desk-forward-'));
  const one = await setup(t, {start:'2026-12-14T10:00:00', dirs:home});
  let two;
  try {
    await one.run('analyze');
    await one.run('analyze');
    assert.equal(one.snap().forward.pending, 1);
    assert.equal(one.snap().forward.effect.excludedDays, 1);
    await one.engine.close();
    two = await setup(t, {start:'2026-12-23T11:00:00', dirs:home, astra:fakeAstra({buy:[]})});
    assert.equal(two.snap().forward.pending, 1);
    assert.deepEqual(two.snap().proposals, []);
    await two.run('analyze');
    const result = two.snap().forward;
    assert.equal(result.pending + result.missing, 0);
    assert.equal(result.groups.passed.samples, 1);
    assert.equal(result.effect.days, 1);
    assert.equal(result.effect.gapBps, 0);
    assert.equal(result.effect.rawMeanBps, result.groups.passed.meanBps);
    assert.ok(result.effect.reviewedMeanBps > 0);
    assert.equal(two.snap().batch, null);
    assert.equal(two.snap().daily.active, false);
    assert.equal(two.snap().paper.fills.length, 0);
    assert.equal(one.kis.posts + two.kis.posts, 0);
    assert.doesNotMatch(JSON.stringify(two.astra.calls), /netBps|forward|rawMeanBps|reviewedMeanBps|improvedDays/);
  } finally {
    await one.engine.close();
    await two?.engine.close();
    await rm(home, {recursive:true, force:true, maxRetries:10});
  }
});
test('통신 중단 후 새 계좌 조회가 성공하면 참고 분석만 수행하고 정기 회차를 유지한다',async t=>{
  let offline=true;
  const ctx=await setup(t,{patch:client=>{
    const quote=client.quote;
    return {quote:async s=>{if(offline)throw Object.assign(Error('offline'),{code:'KIS_NETWORK'});return quote(s);}};
  }});
  await ctx.run('auto',{prepare:true,paper:false,intervalMin:15});
  await ctx.engine.tick();
  assert.match(ctx.snap().analysis.error,/통신/);
  offline=false;
  ctx.advance(60000);
  await ctx.run('sync');
  await ctx.engine.tick();
  await ctx.engine.tick();
  assert.equal(ctx.snap().analysis.reference,true);
  assert.equal(ctx.snap().batch,null);
  assert.equal(ctx.kis.posts,0);
  ctx.advance(14*60000);
  await ctx.engine.tick();
  assert.equal(ctx.snap().analysis.reference,false);
  assert.equal(ctx.kis.posts,0);
});
