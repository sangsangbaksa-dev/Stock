import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {candidateRotation,seoulDay,selectCoverage} from '../lib/krx-universe.js';
import {ordinarySlots,reviewWindows} from '../lib/krx-feed.js';
import {paperBasket} from '../lib/krx-basket.js';
import {cliPromptArgs,subscriptionEnv} from '../lib/claude-subscription.js';

const m=60000, start=Date.parse('2026-12-03T09:30:00+09:00'), code='005930';
function packet(now,urgent=false) {
  return {mode:urgent?'urgent':'full',reviewPolicy:4,budgetPolicy:'subscription-local-v4',
    portfolioBaseline:{version:1,source:'paper',symbols:[code]},paperBasket:{holdings:[{symbol:code}]},
    review:[code],roundTripCostBps:{[code]:30},facts:[{symbol:code,fresh:true}],daily:[{symbol:code,sessions:22}],
    draft:{market:'KRX',version:1,reviewPolicy:4,state:'complete',checkedAt:new Date(now).toISOString(),
      rows:[{symbol:code,currentBps:0,route:urgent?'urgent':'skip',quoteAt:new Date(now-2*m).toISOString(),
        ...(urgent?{trigger:'price'}:{})}]}};
}
test('daily reservations stop automatic prompts before count caps and preserve read-only artifacts',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-auto-'));
  const calls=[];
  const factory=()=>({verify(){},ask(model) {
    calls.push(model);
    return [{symbol:code,thesis:'관측',risk:'반대',invalidation:'조건'}];
  }});
  async function run(i,urgent=false) {
    const now=new Date(start+(i*30+2)*m);
    const day=seoulDay(now);
    const file=join(folder,i+'.json');
    await writeFile(file,JSON.stringify(packet(now,urgent)));
    await writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
      sessionPct:10,weeklyPct:20,fableWeeklyPct:30,usedToday:0}));
    return {file,now,result:await runKrxAutomatic(folder,file,{now,clientFactory:factory})};
  }
  try {
    const first=await run(0);
    assert.equal(first.result.mode,'watched');
    const duplicates=await Promise.all([1,2,3].map(()=>runKrxAutomatic(folder,first.file,{now:first.now,clientFactory:factory})));
    assert.ok(duplicates.every(r=>r.mode==='observe'));
    for (let i=1;i<3;i++) assert.equal((await run(i)).result.mode,'watched');
    assert.equal((await run(3)).result.mode,'observe');
    const urgent=(await run(4,true)).result;
    assert.equal(urgent.mode,'watched');
    assert.equal(urgent.profile,'compact');
    const json=JSON.parse(await readFile(urgent.file,'utf8'));
    assert.equal(json.rows[0].targetBps,undefined);
    assert.equal(json.rows[0].votes,undefined);
    assert.equal(json.rows[0].arguments[0].note,'반대');
    assert.equal((await run(5,true)).result.mode,'observe');
    assert.deepEqual(calls,Array(3).fill('claude-sonnet-5-5').concat('claude-opus-5-5'));
  } finally { await rm(folder,{recursive:true,force:true}); }
});

test('error latches automatic analysis for the rest of the trading day',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-auto-'));
  let verifies=0;
  try {
    for(let i=0;i<2;i++) {
      const now=new Date(start+i*30*m+2*m),file=join(folder,i+'.json');
      await writeFile(file,JSON.stringify(packet(now)));
      await writeFile(join(folder,seoulDay(now)+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),sessionPct:1,
        weeklyPct:2,fableWeeklyPct:3,usedToday:0}));
      const r=await runKrxAutomatic(folder,file,{now,clientFactory:()=>({verify(){verifies++;throw Error('limit');}})});
      assert.equal(r.mode,'observe');
    }
    assert.equal(verifies,1);
  } finally { await rm(folder,{recursive:true,force:true}); }
});

test('four two-hour windows, shorter final interval, and no closing-only normal prompt',()=>{
  const open=start-30*m,end=open+390*m;
  assert.deepEqual(reviewWindows(open,end).map(w=>[(w.start-open)/m,(w.end-open)/m]),[[0,120],[120,240],[240,360],[360,390]]);
  assert.deepEqual(ordinarySlots(open,end).map(slot=>(slot-open)/m),[30,120,240,360]);
  assert.deepEqual(ordinarySlots(open,open+90*m),[open+30*m]);
  assert.deepEqual(ordinarySlots(open,open+30*m),[]);
});
test('one rotating pool covers all sources without quotas, blocked stocks or duplicate candidates',()=>{
  const equities=['KOSPI','KOSDAQ','KONEX'].flatMap((market,i)=>Array.from({length:15},(_,j)=>({
    market,symbol:String(100000+i*100+j),basePrice:10000-i*2000,previousVolume:80000-j,blocked:j===14?'정지':null
  })));
  const selected=(rotation)=>selectCoverage(equities,{},rotation);
  assert.equal(selected(0).length,10);
  assert.ok(selected(0).every(row=>row.market==='KOSPI')); // No per-source quota.
  assert.ok(selected(10).some(row=>row.market==='KONEX'));
  assert.ok(!selected(1).some(row=>row.blocked));
  assert.equal(new Set(selected(1)).size,10);
  assert.notDeepEqual(selected(0).slice(7),selected(1).slice(7));
  const union=new Set(Array.from({length:12},(_,i)=>selected(i)).flat().map(r=>r.symbol));
  assert.equal(union.size,equities.filter(e=>!e.blocked).length);
});
test('weekends do not leave permanent blind spots in a 273-stock rotating pool',()=>{
  const names=Array.from({length:280},(_,i)=>({
    symbol:String(100000+i),market:'KOSDAQ',basePrice:1000,previousVolume:10000-i,blocked:null,
  }));
  const friday=Date.parse('2026-12-04T09:00:00+09:00');
  const monday=Date.parse('2026-12-07T09:00:00+09:00');
  const formatSlot=(start,slot)=>({day:seoulDay(new Date(start)),session:{start},slot:start+slot*30*m});
  assert.equal(candidateRotation(formatSlot(friday,13))+1,candidateRotation(formatSlot(monday,1)));
  assert.throws(()=>candidateRotation(formatSlot(friday+86400000,1)),/슬롯/);
  assert.throws(()=>candidateRotation(formatSlot(friday,0)),/슬롯/);
  const seen=new Set(), legacy=new Set();
  for(let offset=0;offset<14;offset++){
    const open=monday+offset*86400000;
    if(offset%7>=5) continue;
    for(let slot=1;slot<=13;slot++){
      const current=formatSlot(open,slot);
      const oldIndex=Math.floor(Date.parse(current.day)/86400000)*13+slot-1;
      for(const row of selectCoverage(names,{},candidateRotation(current)).slice(7)) seen.add(row.symbol);
      for(const row of selectCoverage(names,{},oldIndex).slice(7)) legacy.add(row.symbol);
    }
  }
  assert.equal(seen.size,273);
  assert.equal(legacy.size,195);
});

test('paper basket holds near ten without inventing unknown sectors or forcing cash deployment',()=>{
  const rows=Array.from({length:16},(_,i)=>({symbol:String(i+100000),quoteAt:'2026-12-03T00:30:00Z',
    sector:i<8?' 업종A ':i<11?'업종B':i<14?'업종C':i===14?'업종D':null}));
  const daily=rows.map(row=>({symbol:row.symbol,bars:Array.from({length:20},(_,i)=>({
    date:'202611'+String(i+1).padStart(2,'0'),c:100+i,v:4_000_000
  }))}));
  const full=paperBasket({draft:{rows},daily});
  assert.equal(full.holdings.length,10);
  assert.equal(full.cashBps,2000);
  assert.equal(full.holdings.filter(r=>r.sector==='업종a').length,3);
  const tight=paperBasket({draft:{rows:rows.slice(0,8)},daily});
  assert.equal(tight.holdings.length,3);
  assert.equal(tight.cashBps,7600);
});
test('thin paper names remain observable but cannot consume the fixed 8% allocation',()=>{
  const setup=[
    ['136660',235,100], // live probe estimate: about KRW 23,500 traded per day
    ['222222',1_000,399_999],
    ['333333',1_000,400_000],
    ['444444',1_000,400_001],
  ];
  const rows=setup.map(([symbol],i)=>({symbol,quoteAt:'2026-12-04T00:30:00Z',sector:'sector'+i}));
  const daily=setup.map(([symbol,c,v])=>({symbol,bars:Array.from({length:20},(_,i)=>({
    date:'202611'+String(i+1).padStart(2,'0'),c,v
  }))}));
  const result=paperBasket({draft:{rows},daily});
  assert.deepEqual(result.holdings.map(row=>row.symbol),['444444','333333']);
  assert.equal(result.capacity.minimumDailyTurnoverKrw,400_000_000);
  assert.equal(result.capacity.liquidityExcluded,2);
  assert.equal(result.cashBps,8400);
  assert.equal(rows.length,4);
});
test('native subprocess receives no API or broker keys and has only one prompt turn',()=>{
  assert.deepEqual(subscriptionEnv({PATH:'path',ANTHROPIC_API_KEY:'key',KIS_SECRET:'key'}),{PATH:'path'});
  const args=cliPromptArgs('claude-sonnet-5-5');
  assert.equal(args[args.indexOf('--max-turns')+1],'1');
  assert.ok(!args.includes('--bare'));
});
