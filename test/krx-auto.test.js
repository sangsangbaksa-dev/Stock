import {basketPacket} from './fixtures/krx-basket-packet.js';
import {krxEntryPolicy} from '../lib/krx-universe.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {annotateWatch,runKrxAutomatic,runKrxScreenedAutomatic} from '../lib/krx-auto.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {readKrxBudgetStatus} from '../lib/krx-budget-store.js';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {candidateRotation,seoulDay,selectCoverage} from '../lib/krx-universe.js';
import {ordinarySlots,reviewWindows} from '../lib/krx-feed.js';
import {parseFlowImport} from '../public/flow-observation.js';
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
    assert.equal(Object.hasOwn(first.result,'deferredUrgent'),false);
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

test('changed usage after authentication fails closed without spending the reservation',async t=>{
  const now=new Date(start+2*m),day=seoulDay(now);
  let elapsed=0;
  t.mock.method(Date,'now',()=>+now+elapsed);
  for (const failure of ['expired','hot','reduced','raised']) {
    const folder=await mkdtemp(join(tmpdir(),'krx-auto-meter-'));
    try {
      elapsed=0;
      const file=join(folder,'packet.json'),meterFile=join(folder,day+'-usage.json');
      const meter=async (checked,weeklyPct,observedBps=0)=>writeFile(meterFile,JSON.stringify({checkedAt:new Date(checked).toISOString(),
        sessionPct:10,weeklyPct,fableWeeklyPct:10,observedBps}));
      const urgent=failure==='hot';
      await Promise.all([writeFile(file,JSON.stringify(packet(now,urgent))),
        meter(failure==='expired'?+now-20*m:+now,10)]);
      let verifies=0,asks=0;
      const clientFactory=()=>({
        async verify() {
          verifies++;
          if (verifies===1) {
            elapsed=1000;
            if (failure==='hot') await meter(+now,85);
            if (failure==='reduced') await meter(+now,10,200);
            if (failure==='raised') await meter(+now,10,40);
          }
        },
        ask(){asks++;return [];}
      });
      const blocked=await runKrxAutomatic(folder,file,{now,clientFactory});
      assert.equal(blocked.mode,'observe');
      assert.match(blocked.reason,failure==='expired'?/20분 이내/:failure==='hot'?/구독 여유/:
        failure==='reduced'?/뒤 구간 또는 긴급 예산/:/기록된 사용량이 증가/);
      assert.equal(verifies,1);
      assert.equal(asks,0);
      assert.deepEqual(await readdir(join(folder,day,'claims')),[]);
      await assert.rejects(readFile(join(folder,day+'-auto-stop.json')),{code:'ENOENT'});

      await meter(+now,10,failure==='raised'?40:0);
      const retried=await runKrxAutomatic(folder,file,{now,clientFactory});
      assert.equal(retried.mode,'no-opinion');
      assert.deepEqual(retried.modelReview,{requested:1,responded:0});
      assert.equal(retried.role,urgent?'urgent':'full');
      assert.equal(asks,1);
      const claims=join(folder,day,'claims'),files=await readdir(claims);
      assert.equal(files.length,1);
      if (failure==='raised') {
        const saved=JSON.parse(await readFile(join(claims,files[0]),'utf8'));
        assert.equal(saved.protectedUsedBps,40+saved.reserveBps);
      }
    } finally { await rm(folder,{recursive:true,force:true}); }
  }
});

test('an empty reply keeps the urgent claim, records no opinion and runs rules without a fake watch file',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-empty-watch-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const now=new Date(start+2*m),day=seoulDay(now),file=join(folder,'packet.json');
  const value=packet(now,true),signal=code+':price:'+value.draft.rows[0].quoteAt;
  value.eventKeys=[signal];
  await Promise.all([
    writeFile(file,JSON.stringify(value)),
    writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
      sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0})),
  ]);
  let calls=0,ruleCalls=0;
  const ask=()=>runKrxAutomatic(folder,file,{now,clientFactory:()=>({verify(){},ask(){calls++;return [];}})});
  const cycle=await runKrxAutoCycle({file,now:()=>now,runClaude:ask,rulesOnly:(file,opts)=>{
    ruleCalls++;
    assert.match(opts.cause,/의견이 없는 요청 종목/);
    assert.deepEqual(opts.symbols,[code]);
    return saveRuleObservation(file,{...opts,now});
  }});
  assert.equal(cycle.failed,false);
  assert.equal(cycle.result.mode,'no-opinion');
  assert.deepEqual(cycle.health.modelReview,{requested:1,responded:0});
  assert.equal(cycle.health.state,'no-opinion');
  assert.equal(cycle.result.fallback.counts.urgent,1);
  assert.match(cycle.result.fallback.file,/\.unanswered\.rules\.json$/);
  assert.equal(ruleCalls,1);
  assert.deepEqual((await readdir(folder)).filter(f=>f.endsWith('.watch.json')),[]);
  const claims=join(folder,day,'claims'),names=await readdir(claims);
  assert.equal(names.length,1);
  assert.deepEqual(JSON.parse(await readFile(join(claims,names[0]),'utf8')).signalKeys,[signal]);
  assert.equal((await ask()).mode,'observe');
  assert.equal(calls,1);
  await assert.rejects(readFile(join(folder,day+'-auto-stop.json')),{code:'ENOENT'});
});

test('urgent alternatives stay on the local receipt, not health or the watch evidence',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-deferred-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const now=new Date(start+2*m),day=seoulDay(now);
  const value=packet(now,true);
  for(const other of ['000660','005380']){
    value.draft.rows.push({...value.draft.rows[0],symbol:other});
    value.facts.push({symbol:other,fresh:true});
    value.daily.push({symbol:other,sessions:22});
    value.roundTripCostBps[other]=30;
  }
  await writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
    sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0}));
  const file=join(folder,'urgent.json');
  await writeFile(file,JSON.stringify(value));
  let calls=0,asked;
  const cycle=await runKrxAutoCycle({file,now:()=>now,runClaude:()=>runKrxAutomatic(folder,file,{
    now,clientFactory:()=>({verify(){},ask(_model,prompt){
      calls++;
      asked=prompt.rows.map(row=>row.symbol);
      return [{symbol:asked[0],thesis:'관측',risk:'반례',invalidation:'조건'}];
    }})
  }),rulesOnly:()=>assert.fail('successful urgent ask should not be relabeled')});
  assert.equal(calls,1);
  assert.equal(asked.length,1);
  assert.deepEqual(cycle.result.symbols,asked);
  assert.deepEqual(new Set(cycle.result.deferredUrgent),new Set(value.draft.rows.map(r=>r.symbol).filter(s=>!asked.includes(s))));
  assert.equal(Object.hasOwn(cycle.health,'deferredUrgent'),false);
  assert.equal(Object.hasOwn(JSON.parse(await readFile(cycle.result.file,'utf8')),'deferredUrgent'),false);
});

test('a partial reply publishes only the actual notes and is distinct from all names observed',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-partial-watch-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const now=new Date(start+2*m),day=seoulDay(now),file=join(folder,'packet.json'),other='000660',notRequested='123456';
  const value=packet(now);
  value.draft.rows.push({...value.draft.rows[0],symbol:other,reason:'완료 시세 확인'});
  value.daily.push({symbol:other,sessions:22});
  value.facts.push({symbol:other,fresh:true});
  value.roundTripCostBps[other]=30;
  value.draft.rows.push({...value.draft.rows[0],symbol:notRequested});
  value.facts.push({symbol:notRequested,fresh:false});
  const existingGeneral=join(folder,'packet.rules.json');
  await writeFile(existingGeneral,'preserve exact full fallback');
  await Promise.all([
    writeFile(file,JSON.stringify(value)),
    writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
      sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0})),
  ]);
  let calls=0;
  const cycle=await runKrxAutoCycle({file,now:()=>now,runClaude:()=>runKrxAutomatic(folder,file,{
    now,clientFactory:()=>({verify(){},ask(_model,prompt){
      calls++;
      assert.deepEqual(new Set(prompt.rows.map(row=>row.symbol)),new Set([code,other]));
      return [{symbol:other,thesis:'확인된 관측',risk:'반례',invalidation:'조건'}];
    }})
  }),rulesOnly:(file,opts)=>{
    assert.deepEqual(opts.symbols,[code]);
    return saveRuleObservation(file,{...opts,now});
  }});
  assert.equal(calls,1);
  assert.equal(cycle.failed,false);
  assert.equal(cycle.health.state,'partial-watch');
  assert.deepEqual(cycle.health.modelReview,{requested:2,responded:1});
  assert.deepEqual(cycle.result.unansweredSymbols,[code]);
  assert.equal(cycle.result.fallback.scope,'unanswered-model-symbols');
  const complement=JSON.parse(await readFile(cycle.result.fallback.file,'utf8'));
  assert.deepEqual(complement.rows.map(row=>row.symbol),[code]);
  assert.doesNotMatch(JSON.stringify(complement),/000660|123456|portfolioSweep/);
  assert.equal(await readFile(existingGeneral,'utf8'),'preserve exact full fallback');
  const stored=JSON.parse(await readFile(cycle.result.file,'utf8'));
  assert.equal(stored.observationOnly,true);
  assert.deepEqual(stored.modelReview,cycle.health.modelReview);
  const [missed,answered]=stored.rows;
  assert.equal(missed.symbol,code);
  assert.equal(missed.arguments,undefined);
  assert.equal(answered.symbol,other);
  assert.equal(answered.reason,'확인된 관측');
  assert.equal(answered.targetBps,undefined);
  const imported=parseFlowImport(stored,{now:+now+10000}).record;
  assert.deepEqual(imported.rows.map(row=>[row.symbol,row.requestStatus,row.response]),[
    [code,'requested',false],[other,'requested',true],[notRequested,'not-requested',false],
  ]);
});

test('a failed dispatch with unknown usage keeps its claim counted',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-auto-invoked-'));
  try {
    const now=new Date(start+2*m),day=seoulDay(now),file=join(folder,'packet.json');
    const value=packet(now,true),signal=code+':price:'+value.draft.rows[0].quoteAt;
    value.eventKeys=[signal];
    await Promise.all([
      writeFile(file,JSON.stringify(value)),
      writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
        sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0}))
    ]);
    let asks=0;
    const result=await runKrxAutomatic(folder,file,{now,clientFactory:()=>({verify(){},
      ask(){asks++;throw Error('timeout after invocation');}})});
    assert.equal(result.mode,'observe');
    assert.equal(asks,1);
    const claims=join(folder,day,'claims'),files=await readdir(claims);
    assert.equal(files.length,1);
    assert.match(files[0],/^\d+-\d+\.json$/);
    const saved=JSON.parse(await readFile(join(claims,files[0]),'utf8'));
    assert.equal(saved.role,'urgent');
    assert.deepEqual(saved.signalKeys,[signal]);
    assert.ok(await readFile(join(folder,day+'-auto-stop.json')));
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
    market,symbol:String(100000+i*100+j),basePrice:10000-i*2000,previousVolume:80000-j,blocked:j===14?'정지':null,group:'ST',entryBlock:j===14?'정지':null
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
    symbol:String(100000+i),market:'KOSDAQ',basePrice:1000,previousVolume:10000-i,blocked:null,group:'ST',entryBlock:null,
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
  const full=paperBasket(basketPacket(rows,daily));
  assert.equal(full.holdings.length,10);
  assert.equal(full.cashBps,2000);
  assert.equal(full.holdings.filter(r=>r.sector==='업종a').length,3);
  const tight=paperBasket(basketPacket(rows.slice(0,8),daily));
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
  const result=paperBasket(basketPacket(rows,daily));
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

test('actual automatic phase records only a sanitized request trace without leaking it to health',async t=>{
  const {normaliseKrxDispatchRecord}=await import('../public/krx-dispatch-record.js');
  const now=new Date(start+2*m);
  const ids=new Set();
  for(const respond of [true,false]){
    const folder=await mkdtemp(join(tmpdir(),'krx-private-dispatch-trace-'));
    t.after(()=>rm(folder,{recursive:true,force:true}));
    const dayDir=join(folder,seoulDay(now));
    const input=join(dayDir,'0030Z.json');
    await mkdir(dayDir);
    await writeFile(input,JSON.stringify(packet(now,true)));
    await writeFile(join(folder,seoulDay(now)+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
      sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0}));
    const execution=await runKrxAutoCycle({file:input,now:()=>now,
      runClaude:file=>runKrxAutomatic(folder,file,{now,clientFactory:()=>({verify(){},
        ask(){return respond?[{symbol:code,thesis:'근거',risk:'위험',invalidation:'조건'}]:[];}})}),
      rulesOnly:(file,opts)=>saveRuleObservation(file,{...opts,now})});
    const traceFile=join(dayDir,Math.floor(+now/(30*m))+(respond?'.watch.json':'.dispatch.json'));
    const stored=JSON.parse(await readFile(traceFile,'utf8'));
    const trace=normaliseKrxDispatchRecord(respond?stored.dispatchTrace:stored);
    assert.ok(trace);
    assert.equal(trace.version,2);
    assert.match(trace.dispatchId,/^[0-9a-f]{32}$/);
    assert.equal(stored.dispatchId,trace.dispatchId);
    assert.ok(!ids.has(trace.dispatchId));
    ids.add(trace.dispatchId);
    assert.equal('dispatchId' in execution.health,false);
    assert.equal(trace.requestedModel,'claude-opus-5-5');
    assert.equal(trace.responseCount,respond?1:0);
    assert.equal(execution.health.state,respond?'watched':'no-opinion');
    assert.equal('reviewScope' in execution.health,false);
    if(respond) {
      const raw=await readFile(input,'utf8');
      const {createHash}=await import('node:crypto');
      const packetHash=createHash('sha256').update(raw).digest('hex');
      const packetProof=createHash('sha256').update('krx-watch-scope/v2\0'+trace.dispatchId+':'+packetHash).digest('hex');
      assert.deepEqual(stored.reviewScope,{packetProof,symbols:[code],unansweredSymbols:[]});
      assert.ok(!JSON.stringify(stored).includes(packetHash));
      const {recoverKrxSlot}=await import('../lib/krx-auto-recovery.js');
      assert.deepEqual(await recoverKrxSlot(folder,input,new Date(+now+5000)),{action:'complete'});
      const altered={...stored,dispatchTrace:{...stored.dispatchTrace,dispatchId:'c'.repeat(32)},dispatchId:'d'.repeat(32)};
      await writeFile(traceFile,JSON.stringify(altered));
      assert.equal((await recoverKrxSlot(folder,input,new Date(+now+5000))).action,'rules-only');
    } else assert.ok(!Object.hasOwn(stored,'reviewScope'));
    assert.equal('dispatchTrace' in execution.health,false);
    assert.equal(Object.keys(trace).includes('symbol'),false);
    assert.equal(Object.keys(trace).includes('rows'),false);
  }
});

test('watch annotation cannot inherit a completed request binding from packet metadata',()=>{
  const input=packet(new Date(start+2*m),true);
  Object.assign(input.draft,{dispatchId:'a'.repeat(32),dispatchTrace:{version:2,dispatchId:'a'.repeat(32)},reviewScope:{packetHash:'a'.repeat(64)}});
  const watch=annotateWatch(input,{symbols:[code]},[]);
  assert.equal(Object.hasOwn(watch,'dispatchId'),false);
  assert.equal(Object.hasOwn(watch,'dispatchTrace'),false);
});

test('terminal auto screen keeps legacy or excluded new entries local before reserving Claude',async t=>{
  const now=new Date(start+2*m),day=seoulDay(now);
  for(const kind of ['legacy','excluded','held-warning','clear']){
    const folder=await mkdtemp(join(tmpdir(),'krx-screened-'));
    t.after(()=>rm(folder,{recursive:true,force:true}));
    const value=packet(now), file=join(folder,'packet.json');
    value.draft.rows[0].listingMarket='KOSPI';
    if(kind==='held-warning'){
      value.portfolioBaseline={version:1,source:'configured',symbols:[code]};
      value.draft.rows[0].currentBps=800;
      await writeFile(join(folder,'positions.json'),JSON.stringify({[code]:800}));
    }
    if(kind!=='legacy'){
      value.universe={dates:{KOSPI:day}};
      value.entryEligibility={[code]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:kind==='clear'?null:'시장경보 지정'}};
    }
    await writeFile(file,JSON.stringify(value));
    await writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
      sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0}));
    let calls=0;
    const cycle=await runKrxAutoCycle({file,now:()=>now,rulesOnly:(path,options)=>saveRuleObservation(path,{...options,now}),
      runClaude:path=>runKrxScreenedAutomatic(folder,path,{now,clientFactory:()=>({verify(){},ask(_model,prompt){
        calls++;
        if(kind==='held-warning') assert.equal(prompt.rows[0].holdingReviewOnly,true);
        return [{symbol:code,thesis:'관측',risk:'반대',invalidation:'조건'}];
      }})})});
    if(kind==='legacy'||kind==='excluded'){
      assert.equal(calls,0);
      assert.equal(cycle.health.state,'rules');
      assert.match(cycle.result.reason,/당일 증권 유형/);
      assert.ok(!(await readdir(folder)).includes(day));
    } else {
      assert.equal(calls,1);
      assert.equal(cycle.health.state,'watched');
    }
  }
});

test('a third distinct urgent prompt is blocked across slots on the same KST day despite weekly headroom',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-urgent-day-cap-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  let asks=0;
  const clientFactory=()=>({verify(){},ask(){
    asks++;return [{symbol:code,thesis:'관측',risk:'반례',invalidation:'조건'}];
  }});
  const inspect=async at=>{
    const day=seoulDay(at),data=packet(at,true),file=join(folder,'local-test-packet.json');
    data.eventKeys=[code+':price:'+data.draft.rows[0].quoteAt];
    await writeFile(file,JSON.stringify(data));
    await writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:at.toISOString(),
      sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0}));
    return runKrxAutomatic(folder,file,{now:at,clientFactory});
  };
  const at=(days,slot)=>new Date(start+days*86400000+(slot*30+2)*m);
  assert.equal((await inspect(at(0,0))).mode,'watched');
  assert.equal((await inspect(at(0,1))).mode,'watched');
  const third=await inspect(at(0,2));
  assert.equal(third.mode,'observe');
  assert.match(third.reason,/거래일 자동 긴급.*2회/);
  assert.equal(asks,2);
  const current=await readKrxBudgetStatus(folder,at(0,2));
  assert.deepEqual(current.automaticClaims,{full:0,urgent:2});
  assert.deepEqual(current.automaticDayCaps,{full:4,urgent:2});
  assert.equal((await inspect(at(1,0))).mode,'watched');
  assert.equal(asks,3);
});

test('offline automatic general and urgent dispatch ignore a missing or hot Fable-only meter but honor the shared guard',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-fable-independent-auto-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const now=new Date(start+2*m),day=seoulDay(now);
  for(const fableWeeklyPct of [undefined,95])for(const urgent of [false,true]){
    const folder=await mkdtemp(join(root,'scope-'));
    const file=join(folder,'packet.json');
    await writeFile(file,JSON.stringify(packet(now,urgent)));
    const meter={checkedAt:now.toISOString(),sessionPct:10,weeklyPct:20,fableWeeklyPct,usedToday:0};
    const usage=join(folder,day+'-usage.json');
    let probes=0;
    const models=[];
    const clientFactory=()=>({verify(){probes++;},ask(model){
      models.push(model);return [{symbol:code,thesis:'합성 관찰',risk:'대안',invalidation:'조건'}];
    }});
    await writeFile(usage,JSON.stringify({...meter,weeklyPct:85}));
    assert.equal((await runKrxAutomatic(folder,file,{now,clientFactory})).mode,'observe');
    assert.equal(probes,0);
    await writeFile(usage,JSON.stringify(meter));
    const before=await readKrxBudgetStatus(folder,now);
    assert.equal(before.fableStage.allowed,false);
    assert.equal(before.fableStage.state,fableWeeklyPct===undefined?'unverified':'limited');
    assert.equal((await runKrxAutomatic(folder,file,{now,clientFactory})).mode,'watched');
    assert.equal(probes,1);
    assert.deepEqual(models,[urgent?'claude-opus-5-5':'claude-sonnet-5-5']);
  }
});
