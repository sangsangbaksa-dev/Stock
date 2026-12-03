import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDesktopCheck,calendarWindow,desktopSlot,validateDesktopAllocation} from '../lib/desktop-check.js';
import {marketCalendar} from '../lib/pipeline.js';
import {defaultSymbols} from '../lib/performance.js';
import {desktopState} from '../public/desktop.js';

const winter=[{date:'2026-11-27',open:'09:30',close:'13:00'},{date:'2026-11-30',open:'09:30',close:'16:00'}];
const summer=[{date:'2026-07-06',open:'09:30',close:'16:00'}];
const slot=(value,calendar=winter)=>desktopSlot(new Date(value),calendar);
const article=(symbol,at,changes={})=>({
  headline:'Quarterly results and guidance update',source:'Test News',symbols:[symbol],symbolCount:1,
  providerId:'42',url:'https://example.com/42',at,...changes
});
function closeAt(t,c) {
  return {t,o:100,h:Math.max(c,100),l:Math.min(c,100),c,v:1000};
}
function run(value,{items=[],shock=null,only=null,seen}={}) {
  const now=new Date(value);
  const timing=desktopSlot(now,winter);
  const series=defaultSymbols.map(symbol=>({symbol,bars:only && symbol!==only ? [] : [
    closeAt('2026-11-30T14:30:00Z',100),
    closeAt('2026-11-30T15:00:00Z',100),
    closeAt('2026-11-30T15:30:00Z',symbol===shock?104:100),
    closeAt('2026-11-30T16:00:00Z',symbol===shock?104:100)
  ]}));
  return buildDesktopCheck({now,timing,series,feed:{items},seen});
}

test('regular market slots use Eastern DST and calendar holidays and early closes',()=>{
  assert.deepEqual(calendarWindow(new Date('2026-11-30T01:00:00Z')),
    {start:'2026-11-29',end:'2026-12-09'});
  assert.equal(slot('2026-11-26T16:00:00Z').nextAt,'2026-11-27T14:30:00.000Z');
  assert.equal(slot('2026-11-26T16:00:00Z').session,undefined);
  assert.equal(slot('2026-11-27T15:01:00Z').full,true);
  assert.equal(slot('2026-11-27T17:31:00Z').full,true);
  assert.equal(slot('2026-11-27T18:01:00Z').full,false);
  assert.equal(slot('2026-11-27T18:01:00Z').nextAt,'2026-11-30T14:30:00.000Z');
  assert.equal(slot('2026-11-27T18:31:00Z').session,undefined);
  assert.equal(slot('2026-11-30T20:31:00Z').full,true);
  assert.equal(slot('2026-07-06T14:03:00Z',summer).full,true);
  assert.equal(slot('2026-07-06T19:32:00Z',summer).full,true);
});

test('regular half-hour outside the two briefings produces a data-only importable draft',()=>{
  const packet=run('2026-11-30T16:02:00Z');
  assert.equal(packet.mode,'data');
  assert.deepEqual(packet.review,[]);
  assert.deepEqual(packet.facts,[]);
  assert.equal(packet.draft.nextAt,null);
  assert.equal(desktopState(packet.draft).snapshot.publication.routing.length,10);
  const full=run('2026-11-30T15:02:00Z');
  assert.equal(full.mode,'full');
  assert.deepEqual(full.review,defaultSymbols);
});

test('exact 4 percent price change reviews only the affected symbol',()=>{
  const packet=run('2026-11-30T16:02:00Z',{shock:defaultSymbols[0]});
  assert.equal(packet.mode,'urgent');
  assert.deepEqual(packet.review,[defaultSymbols[0]]);
  assert.deepEqual(packet.facts.map(item=>item.symbol),[defaultSymbols[0]]);
  assert.equal(packet.draft.rows[0].trigger,'price');
  assert.equal(desktopState(packet.draft).snapshot.publication.routing[0].waiting,false);
  const next=run('2026-11-30T16:32:00Z',{shock:defaultSymbols[0],seen:new Set(packet.eventKeys)});
  assert.equal(next.mode,'data');
});

test('urgent relevance and complete post-publication bar are both required; duplicate articles are suppressed',()=>{
  const [affected,bystander]=defaultSymbols;
  const relevant=article(affected,'2026-11-30T15:45:00Z');
  const ignored=article(bystander,'2026-11-30T15:15:00Z',{headline:'Stocks to watch',providerId:'43'});
  const broad=article(bystander,'2026-11-30T15:15:00Z',{symbolCount:25,providerId:'44'});
  const items=[relevant,ignored,broad];
  const pending=run('2026-11-30T16:02:00Z',{items});
  assert.equal(pending.mode,'data');
  assert.match(pending.draft.rows[0].reason,/뉴스 발표 이후/);
  const ready=run('2026-11-30T16:32:00Z',{items});
  assert.equal(ready.mode,'urgent');
  assert.deepEqual(ready.review,[affected]);
  assert.equal(ready.draft.rows[0].newsAt,relevant.at);
  assert.equal(ready.draft.rows[0].quoteAt,'2026-11-30T16:30:00.000Z');
  assert.equal(run('2026-11-30T16:32:00Z',{items,seen:new Set(ready.eventKeys)}).mode,'data');
  assert.equal(run('2026-11-30T16:32:00Z',{items,only:bystander}).mode,'data');
});

test('calendar requests stay on the Alpaca read-only calendar route',async t=>{
  t.mock.method(globalThis,'fetch',async (input,options)=>{
    const url=new URL(input);
    assert.equal(url.origin,'https://paper-api.alpaca.markets');
    assert.equal(url.pathname,'/v2/calendar');
    assert.equal(url.searchParams.get('start'),'2026-11-27');
    assert.equal(url.searchParams.get('end'),'2026-11-30');
    assert.equal(options.method,undefined);
    return Response.json(winter);
  });
  const keys={ALPACA_KEY:process.env.ALPACA_KEY,ALPACA_SECRET:process.env.ALPACA_SECRET,
    ALPACA_ACCOUNT:process.env.ALPACA_ACCOUNT};
  Object.assign(process.env,{ALPACA_KEY:'test',ALPACA_SECRET:'test',ALPACA_ACCOUNT:'paper'});
  try {
    assert.deepEqual(await marketCalendar('2026-11-27','2026-11-30'),winter);
  } finally {
    for (const [key,value] of Object.entries(keys)) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});

test('desktop allocations constrain new targets while allowing unchanged drift',()=>{
  const rows=defaultSymbols.map(symbol=>({symbol,currentBps:800}));
  assert.doesNotThrow(()=>validateDesktopAllocation(rows));
  assert.throws(()=>validateDesktopAllocation([{...rows[0],targetBps:900},...rows.slice(1)]),/현금 20%/);
  assert.throws(()=>validateDesktopAllocation([{...rows[0],targetBps:99},...rows.slice(1)]),/1~10%/);
  assert.throws(()=>validateDesktopAllocation([{...rows[0],targetBps:0},...rows.slice(1)]),/1~10%/);
  assert.doesNotThrow(()=>validateDesktopAllocation([{...rows[0],currentBps:1100},...rows.slice(1)]));
  const grouped=['AAAA','BBBB','CCCC','DDDD',...defaultSymbols.slice(4)]
    .map((symbol,index)=>({symbol,currentBps:index<4?1000:200}));
  grouped[0].currentBps=800;
  grouped[0].targetBps=1000;
  assert.throws(()=>validateDesktopAllocation(grouped),/그룹별 30%/);
});
