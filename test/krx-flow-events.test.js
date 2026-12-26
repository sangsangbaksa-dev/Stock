import test from 'node:test';
import assert from 'node:assert/strict';
import {flowMissingOutcomesFixture} from './fixtures/flow-missing-outcomes.js';
import {collectFlowEvents,dominantFlow,runFlowEventStudy} from '../public/krx-flow-events.js';

const day=i=>new Date(Date.UTC(2023,0,2+i)).toISOString().slice(0,10);

// 결정적 의사난수
function rng(seed) {let s=seed;return ()=>((s=(s*1103515245+12345)%2147483648)/2147483648);}

// 종목마다 30거래일 간격으로 거래량 급증 사건을 심는다. drift(type,intensity)가 사건 뒤 하루 상승률(bp)이다.
function build({days=400,names=40,drift=()=>0,seed=7}={}) {
  const r=rng(seed);
  const sessions=Array.from({length:days},(_,i)=>({date:day(i),marketClose:1000,symbols:{}}));
  for (let n=0;n<names;n+=1) {
    const symbol=String(100000+n);
    let price=10000,boost=0,left=0;
    for (let i=0;i<days;i+=1) {
      const event=i>=25&&(i+n)%30===0;
      const open=price;
      if (left>0) {price*=1+boost/10000;left-=1;}
      const types=['institution','foreign','retail'];
      const type=types[Math.floor((i+n)/30)%3];
      const intensity=0.0005+r()*0.005;
      const netBuyKrw={institution:-1,foreign:-1,retail:-1};
      netBuyKrw[type]=intensity*1e12;
      sessions[i].symbols[symbol]={open,close:price,volume:event?600000:100000,marketCapKrw:1e12,netBuyKrw};
      if (event) {boost=drift(type,intensity);left=60;}
    }
  }
  return sessions;
}

test('dominant flow keeps the largest positive buyer per market cap and rejects incomplete rows',()=>{
  assert.deepEqual(dominantFlow({marketCapKrw:1000,netBuyKrw:{institution:5,foreign:20,retail:-25}}),{type:'foreign',intensity:0.02});
  assert.equal(dominantFlow({marketCapKrw:1000,netBuyKrw:{institution:-5,foreign:-1,retail:0}}),null);
  assert.equal(dominantFlow({marketCapKrw:1000,netBuyKrw:{institution:5,foreign:1}}),null);
  assert.equal(dominantFlow({netBuyKrw:{institution:5,foreign:1,retail:1}}),null);
});

test('entry uses the next session open so the event-day move is never counted',()=>{
  const sessions=Array.from({length:30},(_,i)=>({date:day(i),marketClose:1000,symbols:{}}));
  for (let n=0;n<10;n+=1) for (let i=0;i<30;i+=1) {
    const after=i>21;
    sessions[i].symbols[String(200000+n)]={open:after?150:100,close:i>=21?150:100,volume:i===21?1000:100,
      marketCapKrw:1e6,netBuyKrw:{institution:10+n,foreign:0,retail:-10}};
  }
  // 사건일 종가에 50% 급등했지만 다음 날 시가부터 변화가 없으므로 순수익은 비용만큼 음수다.
  const out=runFlowEventStudy({sessions,holdoutStart:day(29),horizons:[5],costBps:30,minEvents:1});
  assert.equal(out.events.discovery,10);
  const cell=out.cells.find(c=>c.period==='discovery'&&c.type==='institution');
  for (const q of ['Q1','Q2','Q3','Q4']) if (cell[q].n) assert.equal(cell[q].meanBps,-30);
});

test('quartile cuts come only from discovery and dense overlapping events cannot establish independent significance',()=>{
  const constant=runFlowEventStudy({sessions:build({drift:(type,x)=>type==='institution'&&x>0.004?15:0}),holdoutStart:day(250),horizons:[5,20],costBps:30,minEvents:10});
  const fixed=constant.verdicts.find(v=>v.type==='institution');assert.equal(fixed.holdoutQ4.tStat,null);assert.equal(fixed.verdict,'insufficient');
  const sessions=build({drift:(type,x)=>type==='institution'&&x>0.004?10+1000*x:0});
  const out=runFlowEventStudy({sessions,holdoutStart:day(250),horizons:[5,20],costBps:30,minEvents:10});
  const inst=out.verdicts.find(v=>v.type==='institution');
  assert.equal(inst.verdict,'insufficient');
  assert.ok(inst.discoveryQ4.windows<10||inst.holdoutQ4.windows<10);
  assert.ok(inst.holdoutQ4.meanBps>0);
  for (const type of ['foreign','retail']) assert.notEqual(out.verdicts.find(v=>v.type===type).verdict,'hypothesis-survives');
  // 평가 구간 강도를 바꿔도 동결한 경계는 그대로다
  const changed=structuredClone(sessions);
  for (const s of changed.slice(250)) for (const row of Object.values(s.symbols)) for (const k in row.netBuyKrw) if (row.netBuyKrw[k]>0) row.netBuyKrw[k]*=3;
  const again=runFlowEventStudy({sessions:changed,holdoutStart:day(250),horizons:[5,20],costBps:30,minEvents:10});
  assert.deepEqual(again.quartileCuts,out.quartileCuts);
});

test('a gross edge smaller than the round-trip cost is not supported',()=>{
  const sessions=build({drift:(type,x)=>type==='institution'&&x>0.004?0.5:0});
  const out=runFlowEventStudy({sessions,holdoutStart:day(250),horizons:[20],costBps:60,minEvents:10});
  const v=out.verdicts.find(v=>v.type==='institution');
  assert.notEqual(v.verdict,'hypothesis-survives');assert.ok(v.holdoutQ4.meanBps<0);
});

test('overlapping events for the same name inside the longest horizon are dropped',()=>{
  const sessions=build({days:200,names:3});
  const out=runFlowEventStudy({sessions,holdoutStart:day(120),horizons:[50]});
  assert.ok(out.events.nonOverlapping<out.events.detected);
});

test('the holdout date must be fixed before running',()=>{
  assert.throws(()=>runFlowEventStudy({sessions:build({days:40,names:1})}),/holdoutStart/);
  assert.throws(()=>runFlowEventStudy({sessions:build({days:40,names:1}),holdoutStart:day(30),horizons:[0]}),/horizons/);
});

test('discovery outcomes that end inside the holdout are purged, so holdout prices cannot leak back',()=>{
  const sessions=build({drift:(type,x)=>type==='institution'&&x>0.004?15:0});
  const input={sessions,holdoutStart:day(250),costBps:30};
  const base=collectFlowEvents(input,{volumeRatio:5,horizon:20});
  const discovery=base.events.filter(e=>e.period==='discovery');
  assert.ok(discovery.length&&discovery.every(e=>sessions[e.exitIndex].date<input.holdoutStart));
  assert.ok(base.purged>0);
  // 평가 구간 가격을 바꿔도 탐색 결과는 한 건도 달라지지 않는다.
  const changed=structuredClone(sessions);
  for (const s of changed.slice(250)) for (const row of Object.values(s.symbols)) {row.open*=2;row.close*=3;}
  const again=collectFlowEvents({...input,sessions:changed},{volumeRatio:5,horizon:20});
  assert.deepEqual(again.events.filter(e=>e.period==='discovery').map(e=>e.netBps),discovery.map(e=>e.netBps));
  const cell=x=>runFlowEventStudy({...input,sessions:x,horizons:[20],minEvents:10}).cells.filter(c=>c.period==='discovery');
  assert.deepEqual(cell(changed),cell(sessions));
  assert.ok(cell(sessions).some(c=>c.purged>0));
});


test('flat prices cannot gain from negative scalar or mapped costs, including empty event samples',async()=>{
 const {edgeLabDemoInput}=await import('../public/krx-edge-lab-demo.js');
 const input=edgeLabDemoInput({names:12,days:160});
 for(const session of input.sessions){session.marketClose=100;for(const row of Object.values(session.symbols)){row.open=10000;row.close=10000;}}
 const opts={volumeRatio:3,horizon:1};
 for(const [costBps,costMultiplier,expected] of [[0,1,0],[35,1,-35],[35,2,-70]]){
   const r=collectFlowEvents({...input,costBps},{...opts,costMultiplier});
   assert.ok(r.events.length);assert.ok(r.events.every(e=>e.netBps===expected));
 }
 const noEvents={...input,sessions:input.sessions.map(x=>({...x,symbols:{}}))};
 for(const bad of [-35,2001,Infinity,{default:-35},{default:35,symbols:{900001:-1}}])for(const src of [input,noEvents]){
   assert.throws(()=>collectFlowEvents({...src,costBps:bad},opts),/비용/);
   assert.throws(()=>runFlowEventStudy({...src,costBps:bad,horizons:[1]}),/비용/);
 }
 for(const costMultiplier of [-2,0,0.5,Infinity,11])assert.throws(()=>collectFlowEvents(noEvents,{...opts,costMultiplier}),/비용 배수/);
});
test('halted or price-less days anywhere inside an event horizon never yield a scored return',async()=>{
 const {edgeLabDemoInput}=await import('../public/krx-edge-lab-demo.js');
 const input=edgeLabDemoInput({names:40,days:260}),opts={volumeRatio:3,horizon:5};
 const baseline=collectFlowEvents(input,opts),event=baseline.events[0];
 assert.ok(event&&event.exitIndex>=event.index+2);
 for(const [at,patch] of [[event.exitIndex,{halted:true}],[event.index+2,{close:null}],[event.index+2,{corporateAction:true}],[event.exitIndex,{close:0}]]){
  const changed=structuredClone(input);Object.assign(changed.sessions[at].symbols[event.symbol],patch);
  const result=collectFlowEvents(changed,opts);
  assert.ok(!result.events.some(e=>e.symbol===event.symbol&&e.index===event.index));
  assert.ok(result.missing>baseline.missing);
 }
});

test('the newest observed event is detected and pending until its next-session outcome arrives',()=>{
 const dates=[];for(let i=0;dates.length<36;i++){const d=new Date(Date.UTC(2026,9,1+i));if(d.getUTCDay()!==0&&d.getUTCDay()!==6)dates.push(d.toISOString().slice(0,10));}
 const sessions=dates.map((date,t)=>({date,marketClose:100,symbols:Object.fromEntries(Array.from({length:9},(_,i)=>[String(900001+i),{
  open:100,close:100,volume:(i<8&&t===21||i===8&&t===34)?600:100,marketCapKrw:1000000,netBuyKrw:{institution:100+i*10,foreign:0,retail:-10},halted:false,corporateAction:false
 }]))}));
 const input={sessions:sessions.slice(0,35),holdoutStart:dates[30],costBps:30,horizons:[1],volumeRatio:3};
 const before=runFlowEventStudy(input),after=runFlowEventStudy({...input,sessions});
 const cell=r=>r.cells.find(c=>c.period==='holdout'&&c.type==='institution');
 assert.equal(before.events.detected,9);assert.equal(before.events.holdout,1);assert.equal(after.events.detected,9);
 assert.equal(cell(before).pending,1);assert.equal(cell(before).Q4.n,0);assert.equal(cell(before).coverage.Q4.pending,1);assert.equal(cell(before).coverage.Q4.missing,0);
 assert.equal(cell(after).pending,0);assert.equal(cell(after).Q4.n,1);assert.equal(cell(after).Q4.meanBps,-30);
 const a=collectFlowEvents(input,{volumeRatio:3,horizon:1}),b=collectFlowEvents({...input,sessions},{volumeRatio:3,horizon:1});
 assert.equal(a.pending,1);assert.equal(a.outcomeCoverage.holdout.institution.Q4.pending,1);assert.equal(a.outcomeCoverage.holdout.institution.Q4.missing,0);assert.equal(b.pending,0);assert.equal(b.events.length,a.events.length+1);
 // A valid newest event remains pending even when there is no quartile baseline.
 const noTraining={...input,sessions:input.sessions.map((s,t)=>t!==21?s:{...s,symbols:Object.fromEntries(Object.entries(s.symbols).map(([id,q])=>[id,{...q,volume:100}]))})};
 assert.equal(runFlowEventStudy(noTraining).cells.find(c=>c.period==='holdout'&&c.type==='institution').pending,1);
});

test('tied net buyer maxima are excluded, not silently assigned to institutions',()=>{
 const row=(institution,foreign,retail)=>({marketCapKrw:1000000,netBuyKrw:{institution,foreign,retail}});
 for(const v of [[100,100,-200],[100,-200,100],[-200,100,100],[100,100,100]])assert.equal(dominantFlow(row(...v)),null);
 assert.deepEqual(dominantFlow(row(5,5,10)),{type:'retail',intensity:.00001});
 const sessions=Array.from({length:77},(_,i)=>({date:day(i),marketClose:1000,symbols:{}}));
 for(let n=0;n<16;n++){const symbol=String(900001+n);for(let i=0;i<sessions.length;i++){
   const event=i===21+n||i===55+n, after=i===22+n||i===56+n;
   sessions[i].symbols[symbol]={...row(100+n,100+n,-2*(100+n)),open:10000,close:10000+(after?10*(n-8):0),volume:event?600:100};
 }}
 const input={sessions,holdoutStart:day(50),horizons:[1],costBps:1,minEvents:3};
 const out=runFlowEventStudy(input);assert.equal(out.events.detected,0);assert.equal(out.events.tiedFlowExcluded,32);
 assert.doesNotMatch(JSON.stringify(out),/"hypothesis-survives"/);
 const collect=collectFlowEvents(input,{horizon:1});assert.equal(collect.events.length,0);assert.equal(collect.tiedFlowExcluded,32);
});

test('hypothesis gate uses unrounded significance rather than promoting a near miss',()=>{
 const run=last=>{
  const net=[-50,-45,-40,-35,0,10,100,last];
  const sessions=Array.from({length:66},(_,i)=>({date:day(i),marketClose:1000,symbols:{}}));
  for(let n=0;n<8;n++){const symbol=String(900001+n);for(let i=0;i<sessions.length;i++){
    const event=i===21+n||i===55+n, after=i===22+n||i===56+n;
    sessions[i].symbols[symbol]={marketCapKrw:1e6,netBuyKrw:{institution:100+n,foreign:0,retail:-100-n},open:10000,close:10000+(after?net[n]+1:0),volume:event?600:100};
  }}
  return runFlowEventStudy({sessions,holdoutStart:day(50),horizons:[1],costBps:1,minEvents:2}).verdicts.find(v=>v.type==='institution');
 };
 const below=run(301),exact=run(300),above=run(299);
 assert.ok(below.holdoutQ4.tStat<2&&below.holdoutQ4.tStat>1.99);assert.equal(below.verdict,'not-supported');
 assert.equal(exact.holdoutQ4.tStat,2);assert.equal(exact.verdict,'hypothesis-survives');
 assert.ok(above.holdoutQ4.tStat>2);assert.equal(above.verdict,'hypothesis-survives');
});

test('historical flow study cannot compress a missing real trading session into a falsely profitable next day',async()=>{
 const {isKrxSession}=await import('../public/krx-sessions.js');
 const dates=[];for(let t=Date.parse('2026-10-12T00:00:00Z');dates.length<42;t+=86400000){const d=new Date(t).toISOString().slice(0,10);if(isKrxSession(d))dates.push(d);}
 const symbols=Array.from({length:9},(_,i)=>String(900001+i));
 const sessions=dates.map((date,k)=>({date,marketClose:1000,symbols:Object.fromEntries(symbols.map((symbol,i)=>[symbol,{
 open:100,close:k===32&&i===8?150:100,volume:(k===20&&i<8||k===30&&i===8)?1000:100,marketCapKrw:1e9,
 netBuyKrw:{institution:(i+1)*1e6,foreign:0,retail:0},halted:false,corporateAction:false}]))}));
 const input={inputKind:'historical-unverified',source:'synthetic validation fixture',sessions,holdoutStart:dates[27],costBps:20,horizons:[1],minEvents:1};
 const full=collectFlowEvents(input,{horizon:1}),hold=full.events.find(e=>e.period==='holdout');
 assert.equal(full.calendarBasis,'known-krx-calendar');assert.equal(hold.netBps,-20);assert.equal(dates[hold.exitIndex],dates[31]);
 const removed={...input,sessions:sessions.filter((_,i)=>i!==31)};
 assert.throws(()=>collectFlowEvents(removed,{horizon:1}),/거래일.*누락|누락.*거래일/);
 assert.throws(()=>runFlowEventStudy(removed),/거래일.*누락|누락.*거래일/);
 const lookback={...input,sessions:sessions.filter((_,i)=>i!==10)};
 assert.throws(()=>runFlowEventStudy(lookback),/거래일.*누락|누락.*거래일/);
});

test('historical flow dates outside the built-in table require explicit weekday coverage',()=>{
 const sessions=build({days:40,names:4}).filter(s=>![0,6].includes(new Date(s.date+'T00:00:00Z').getUTCDay()));
 const input={sessions,holdoutStart:sessions[22].date,costBps:20,horizons:[1],inputKind:'historical-unverified'};
 assert.throws(()=>runFlowEventStudy(input),/거래일 표가 누락/);
 const calendar=Object.fromEntries(sessions.map(s=>[s.date,{open:'09:00',close:'15:30'}]));
 const valid=runFlowEventStudy({...input,calendar});assert.equal(valid.calendarBasis,'declared-calendar');assert.match(valid.calendarNotice,/표 자체는 미검증/);
 const gap=sessions[11].date;delete calendar[gap];
 assert.throws(()=>runFlowEventStudy({...input,calendar,sessions:sessions.filter(s=>s.date!==gap)}),/거래일 표가 누락/);
 const synthetic=runFlowEventStudy({...input,inputKind:'synthetic'});assert.equal(synthetic.calendarBasis,'input-sequence');assert.match(synthetic.entry,/실제 거래일 미검증/);
});

test('deleting only elapsed losing outcomes cannot turn a fixed flow cohort into a surviving hypothesis',async()=>{
 const {runEdgeLab,edgeLabReport}=await import('../public/krx-edge-lab.js');
 const {complete:input,missing,symbols,eventIndex}=flowMissingOutcomesFixture();
 const complete=runFlowEventStudy(input),labComplete=runEdgeLab(input);
 const completeCell=complete.cells.find(c=>c.period==='holdout'&&c.type==='institution');
 assert.equal(complete.events.detected,25);assert.equal(completeCell.Q4.n,12);assert.equal(completeCell.Q4.meanBps,-3495);
 assert.equal(labComplete.results[0].state,'killed');assert.notEqual(complete.verdicts[0].verdict,'hypothesis-survives');
 const result=runFlowEventStudy(missing),lab=runEdgeLab(missing),cell=result.cells.find(c=>c.period==='holdout'&&c.type==='institution');
 assert.equal(result.events.detected,25);assert.equal(cell.Q4.n,3);assert.equal(cell.Q4.meanBps,1080);assert.equal(cell.q4MinusQ1Bps,null);assert.equal(cell.observedQ4MinusQ1Bps,1100);
 assert.equal(result.verdicts[0].verdict,'insufficient');assert.match(result.verdicts[0].reason,/누락/);
 assert.equal(lab.results[0].state,'killed');assert.equal(lab.results[0].round,0);assert.match(lab.results[0].reason,/누락/);
 assert.equal(cell.coverage.Q4.missing,9);assert.equal(cell.coverage.Q4.scored,3);
 assert.equal(lab.results[0].coverage.holdout.missing,9);assert.equal(lab.results[0].coverage.holdout.scored,3);
 assert.match(edgeLabReport(lab),/누락 9건/);
 const comparator=structuredClone(input);delete comparator.sessions[eventIndex(24)+1].symbols[symbols[24]];
 const q1=runFlowEventStudy(comparator);assert.equal(q1.verdicts[0].verdict,'insufficient');assert.equal(q1.cells.find(c=>c.period==='holdout'&&c.type==='institution').coverage.Q1.missing,1);

});

test('historical flow and Edge Lab reject aliases that clone a single winning symbol',async()=>{
 const {runEdgeLab}=await import('../public/krx-edge-lab.js');
 const dates=[],calendar={};
 for(let t=Date.UTC(2023,0,2);dates.length<540;t+=86400000){
   const date=new Date(t).toISOString().slice(0,10);
   if([0,6].includes(new Date(t).getUTCDay()))calendar[date]=null;
   else{calendar[date]={open:'09:00',close:'15:30'};dates.push(date);}
 }
 const discovery=Array.from({length:12},(_,i)=>21+21*i),holdout=Array.from({length:12},(_,i)=>280+21*i),eventDates=new Set([...discovery,...holdout]);
 const sessions=dates.map((date,i)=>({date,marketClose:1000,symbols:Object.fromEntries(Array.from({length:8},(_,n)=>{
   const event=eventDates.has(i),after=eventDates.has(i-1),p=(i-1<275?discovery:holdout).indexOf(i-1);
   const delta=after&&n>=6?(n===7&&i>=275?-2000:1000+(p%3)*10):0;
   return [String(310000+n),{open:10000,close:10000+delta,volume:event?1000:100,marketCapKrw:1e9,
     netBuyKrw:{institution:(n+1)*1e6,foreign:0,retail:0},halted:false,corporateAction:false}];
 }))}));
 const input={inputKind:'historical-unverified',source:'synthetic alias validation fixture',sessions,calendar,holdoutStart:dates[275],costBps:20,horizons:[1],minEvents:10,variants:[{volumeRatio:5,horizon:1,type:'institution'}]};
 const base=runEdgeLab(input);assert.equal(base.results[0].state,'killed');assert.equal(base.results[0].round,2);
 assert.equal(runFlowEventStudy(input).verdicts.find(v=>v.type==='institution').verdict,'not-supported');
 const aliased=structuredClone(input);
 for(const day of aliased.sessions.slice(259))for(const alias of ['A310006','KRX310006','310006.KS'])day.symbols[alias]=structuredClone(day.symbols['310006']);
 assert.throws(()=>runFlowEventStudy(aliased),/표준 6자리 국내 종목코드/);
 assert.throws(()=>runEdgeLab(aliased),/표준 6자리 국내 종목코드/);
 const simulated=runEdgeLab({...aliased,inputKind:'synthetic'});assert.equal(simulated.results[0].state,'survived','synthetic aliases verify the prior weighting distortion without historical evidence');
 const letters=structuredClone(input);for(const d of letters.sessions){d.symbols['31A006']=d.symbols['310006'];delete d.symbols['310006'];}
 assert.equal(runEdgeLab(letters).results[0].holdoutMeanBps,base.results[0].holdoutMeanBps);
 assert.throws(()=>runFlowEventStudy({...input,costBps:{default:20,symbols:{'310006.KS':10}}}),/비용의 종목코드/);
 const malformed=structuredClone(input);malformed.sessions[0].symbols=[];assert.throws(()=>runFlowEventStudy(malformed),/종목 자료 형식/);
});

test('historical survival requires explicit false halt and corporate-action observations, not absent fields',async()=>{
 const {runEdgeLab}=await import('../public/krx-edge-lab.js');
 const dates=[],calendar={};for(let t=Date.UTC(2023,0,2);dates.length<540;t+=86400000){const date=new Date(t).toISOString().slice(0,10);if([0,6].includes(new Date(t).getUTCDay()))calendar[date]=null;else{calendar[date]={open:'09:00',close:'15:30'};dates.push(date);}}
 const discovery=Array.from({length:12},(_,i)=>21+21*i),holdout=Array.from({length:12},(_,i)=>280+21*i),eventDates=new Set([...discovery,...holdout]);
 const sessions=dates.map((date,i)=>({date,marketClose:10000,symbols:Object.fromEntries(Array.from({length:8},(_,n)=>{
  const event=eventDates.has(i),after=eventDates.has(i-1),p=(i-1<275?discovery:holdout).indexOf(i-1);
  const delta=after&&n>=6?1000+(p%3)*10:0;
  return [String(310000+n),{open:10000,close:10000+delta,volume:event?1000:100,marketCapKrw:1e9,netBuyKrw:{institution:(n+1)*1e6,foreign:0,retail:0},halted:false,corporateAction:false}];
 }))}));
 const input={inputKind:'historical-unverified',source:'synthetic validation fixture',sessions,calendar,holdoutStart:dates[275],costBps:20,horizons:[1],minEvents:10,variants:[{volumeRatio:5,horizon:1,type:'institution'}]};
 const read=x=>({flow:runFlowEventStudy(x),lab:runEdgeLab(x),collected:collectFlowEvents(x,{horizon:1})});
 const good=read(input);assert.equal(good.flow.verdicts[0].verdict,'hypothesis-survives');assert.equal(good.lab.results[0].state,'survived');
 for(const field of ['corporateAction','halted'])for(const value of ['absent',null,true]){
  const x=structuredClone(input),row=x.sessions[281].symbols['310007'];if(value==='absent')delete row[field];else row[field]=value;
  const measured=read(x),cell=measured.flow.cells.find(c=>c.period==='holdout'&&c.type==='institution');
  assert.equal(measured.flow.verdicts[0].verdict,'insufficient');assert.equal(cell.coverage.Q4.missing,1);assert.equal(cell.Q4.n,22);assert.equal(measured.lab.results[0].state,'killed');assert.equal(measured.lab.results[0].round,0);
  assert.ok(!measured.collected.events.some(e=>e.symbol==='310007'&&e.index===280));
 }
 const synthetic=structuredClone(input);synthetic.inputKind='synthetic';delete synthetic.sessions[281].symbols['310007'].corporateAction;
 assert.equal(read(synthetic).flow.verdicts[0].verdict,'hypothesis-survives');
 const missingLookback=structuredClone(input);delete missingLookback.sessions[279].symbols['310007'].halted;
 assert.equal(read(missingLookback).flow.verdicts[0].verdict,'insufficient');
});

test('historical flow never accepts a declared early opening on the confirmed delayed Jan 4 session',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2027-01-04T09:45:00+09:00')});
 const {isKrxSession}=await import('../public/krx-sessions.js');const dates=[];for(let t=Date.UTC(2027,0,4);dates.length<22;t-=86400000){const date=new Date(t).toISOString().slice(0,10);if(isKrxSession(date))dates.unshift(date);}
 const input={inputKind:'historical-unverified',source:'synthetic delayed-open regression',sessions:dates.map(date=>({date,marketClose:10000,symbols:{'900001':{open:10000,close:10000,volume:100,marketCapKrw:1e9,netBuyKrw:{institution:1e6,foreign:0,retail:0},halted:false,corporateAction:false}}})),holdoutStart:'2027-01-04',costBps:20,horizons:[1],calendar:{'2027-01-04':{open:'09:00',close:'09:30'}}};
 assert.throws(()=>runFlowEventStudy(input),/2027-01-04 확인된 개장 시각/);input.calendar['2027-01-04']={open:'10:00',close:'15:30'};
 assert.throws(()=>runFlowEventStudy(input),/장 마감/);
});
