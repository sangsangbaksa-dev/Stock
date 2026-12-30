// 합성 달력과 세 종목, 모의 계좌만으로 장중 첫 판단부터 90일 보존·재시작까지 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEngine} from '../desk-app/lib/engine.js';
import {createFakeKis, fakeStocks} from '../desk-app/lib/kis-fake.js';
import {flatMinutes} from './fixtures/desk-app-signals.js';

const symbols = ['000660','373220','207940'];
const stocks = symbols.map(symbol => fakeStocks.find(s => s.symbol === symbol));
import {krxOperatingCalendar} from '../lib/krx-market-calendar.js';
const calendar=krxOperatingCalendar({});
const dates = [];
for (let ms = Date.UTC(2026,7,3); dates.length < 148; ms += 86400000) {
  const date = new Date(ms), day = date.toISOString().slice(0,10);
  if (![0,6].includes(date.getUTCDay()) && calendar[day]!==null)
    dates.push(day);
}
const first = 62, last = dates.length - 1;
const close = (s,i) => [20000 + i*100, 60000 + i*10, 100000 - i*100][s];
const open = (s,i) => close(s,i) + (s === 2 ? i%3 * 2000 : 0);
const prices = symbols.map((symbol,s) => dates.map((date,i) => ({
  date, open:open(s,i), close:close(s,i), low:close(s,i), high:open(s,i), volume:150000
})));

// 1주 거래의 양쪽 비용은 입력 일봉에서 직접 계산한다.
function outcome(s,i) {
  const entry = open(s,i+1), exit = open(s,i+6);
  const paid = entry + 2 * Math.ceil(entry/1000);
  const received = exit - Math.ceil(3*exit/1000) - Math.ceil(exit/1000);
  return (received/paid-1)*10000;
}
const average = values => values.length ? Math.round(values.reduce((a,b) => a+b,0)/values.length) || 0 : null;
function verify(report, now) {
  const kept = [];
  for (let i = first; i <= now; i++) if (Date.parse(dates[now])-Date.parse(dates[i]) < 90*86400000) kept.push(i);
  const done = kept.filter(i => i+6 < now);
  assert.equal(report.since,dates[kept[0]]);
  assert.equal(report.through,dates[now]);
  assert.equal(report.missing,0);
  assert.equal(report.pending,3*(kept.length-done.length));
  const results = done.map(i => [0,1,2].map(s => outcome(s,i)));
  for (const [group,indices] of Object.entries({all:[0,1,2],passed:[0,1,2],deferred:[],costWatch:[1,2]})) {
    const values = results.flatMap(row => indices.map(i => row[i]));
    assert.deepEqual(report.groups[group], {
      samples:values.length, days:indices.length ? done.length : 0, meanBps:average(values),
      positive:values.filter(v=>v>0).length, worstBps:values.length ? Math.round(Math.min(...values)) : null
    });
  }
  assert.deepEqual(report.effect, {
    days:done.length, changedDays:0, excludedDays:kept.length-done.length,
    improvedDays:0,worseDays:0,
    rawMeanBps:average(results.map(([a,b,c])=>(a+b+c)/3)),
    reviewedMeanBps:average(results.map(([a,b,c])=>(a+b+c)/3)),
    gapBps:average(results.map(()=>0))
  });
}

test('합성 86거래일의 사후 점검은 연말·재시작·중복 회차·90일 만료를 거쳐도 매일의 수기 원장과 같다', async t => {
  const root = await mkdtemp(join(tmpdir(),'desk-forward-'));
  let cursor = first, minutes = 0, calls = 0, attempts = 0;
  const clock = () => new Date(Date.parse(dates[cursor]+'T11:00:00+09:00') + minutes*60000);
  const fake = createFakeKis({clock});
  const kis = {...fake,
    request:async () => { attempts++; throw Error('이 시험에는 주문이 없습니다.'); },
    isTradingDay:async day=>dates.includes(day),
    balance:async () => ({...await fake.balance(),holdings:[],stockValueKrw:0,purchaseKrw:0,
      totalAssetKrw:10000000,depositKrw:10000000,d2DepositKrw:10000000,prevTotalAssetKrw:10000000,evalPnlKrw:0}),
    minuteBars:flatMinutes,headlines:async()=>[],
    dailyBars:async (symbol,n) => prices[symbols.indexOf(symbol)].slice(cursor+1-n,cursor+1),
    quote:async symbol => {
      const s=symbols.indexOf(symbol), q=prices[s][cursor];
      return {...q,symbol,price:q.close,at:clock().toISOString(),sector:stocks[s].sector,
        change:q.close-close(s,cursor-1),halted:false,vi:false};
    }
  };
  const create = () => createEngine({root,folder:join(root,'kr'),demo:true,clock,kis,universe:async()=>stocks,
    astra:async rows => {
      calls++;
      return rows.map(r => ({action:r.eligible?'buy':'hold',reason:'합성 매수 초안'}));
    }});
  let engine = await create();
  t.after(async()=>{ await engine.close(); await rm(root,{recursive:true,force:true,maxRetries:10}); });
  let repeated = 0;
  for (let i=first; i<=last; i++) {
    cursor=i;
    minutes=0;
    await engine.action('analyze');
    const snapshot=engine.snapshot();
    assert.equal(snapshot.circuit.reference,false);
    assert.deepEqual(snapshot.circuit.rows.map(r=>r.action),['buy','buy','buy']);
    assert.equal(snapshot.batch,null);
    assert.equal(snapshot.daily.active,false);
    verify(snapshot.forward,cursor);
    if ((cursor-first)%11===0) {
      minutes=15;
      await engine.action('analyze');
      repeated++;
      assert.deepEqual(engine.snapshot().forward,snapshot.forward);
    }
    if ([first+3,first+41,first+76].includes(cursor)) {
      await engine.close();
      const saved = JSON.parse(await readFile(join(root,'history.json'),'utf8'));
      assert.equal(saved.forward.length,snapshot.forward.pending+snapshot.forward.groups.all.samples);
      assert.equal(new Set(saved.forward.map(r=>r.symbol+r.day)).size,saved.forward.length);
      engine=await create();
      assert.deepEqual(engine.snapshot().forward,snapshot.forward);
    }
  }
  assert.equal(calls,86+repeated);
  assert.equal(attempts,0);
  assert.equal(fake.posts,0);
});
