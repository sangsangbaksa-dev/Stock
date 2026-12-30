import test from 'node:test';
import assert from 'node:assert/strict';
import {clusteredT,edgeLabReport,runEdgeLab} from '../public/krx-edge-lab.js';
import {studentTInv} from '../public/krx-quant-stats.js';
import {separateWindows} from './fixtures/edge-independent.js';

const day=i=>new Date(Date.UTC(2023,0,2+i)).toISOString().slice(0,10);
function rng(seed) {let s=seed;return ()=>((s=(s*1103515245+12345)%2147483648)/2147483648);}

// 종목마다 30거래일 간격으로 거래량 6배 사건을 심고, drift(type,intensity)를 이후 하루 상승률(bp)로 준다.
function build({days=420,names=60,drift=()=>0,noise=40,seed=11,crashAt=null}={}) {
  const r=rng(seed);
  const sessions=Array.from({length:days},(_,i)=>({date:day(i),marketClose:crashAt!==null&&i>=crashAt?Math.max(900,1000-(i-crashAt+1)*20):1000,symbols:{}}));
  for (let n=0;n<names;n+=1) {
    const symbol=String(300000+n);
    let price=10000,boost=0,left=0;
    for (let i=0;i<days;i+=1) {
      const event=i>=25&&(i+n)%30===0;
      const open=price;
      price*=1+((r()-0.5)*noise+(left>0?boost:0))/10000;
      if (crashAt!==null&&i>=crashAt&&i<crashAt+5) price*=0.94;
      if (left>0) left-=1;
      const type=['institution','foreign','retail'][Math.floor((i+n)/30)%3];
      const intensity=0.0005+r()*0.005;
      const netBuyKrw={institution:-1,foreign:-1,retail:-1};
      netBuyKrw[type]=intensity*1e12;
      sessions[i].symbols[symbol]={open,close:price,volume:event?600000:100000,marketCapKrw:1e12,netBuyKrw};
      if (event) {boost=drift(type,intensity);left=25;}
    }
  }
  return sessions;
}
const variants=[{volumeRatio:5,horizon:20,type:'institution'},{volumeRatio:5,horizon:20,type:'retail'}];

test('a planted edge survives every round and the others are killed with a named round',()=>{
  const sessions=separateWindows();
  const lab=runEdgeLab({sessions,holdoutStart:day(275),costBps:30,minEvents:10,variants},{now:new Date('2026-12-09T00:00:00Z')});
  const inst=lab.results.find(r=>r.type==='institution');
  assert.equal(inst.state,'survived',inst.reason);assert.equal(inst.crashStatus,'unobserved');assert.equal(inst.crashReason,'no-crash-in-holdout');assert.match(inst.reason,/폭락 미검증/);assert.equal(lab.fullyTested,0);assert.equal(lab.conditional,1);
  const retail=lab.results.find(r=>r.type==='retail');
  assert.equal(retail.state,'killed');
  assert.ok(retail.round>=1,retail.reason);
  const report=edgeLabReport(lab);
  assert.match(report,/아침 폐기 보고서 \(2026-12-09\)/);
  assert.match(report,/institution·5배·20일/);
  assert.match(report,/매매 승인이 아닙니다/);
});

test('an edge that only clears the base cost is killed by the doubled-cost round',()=>{
  // 20일 동안 하루 2.5bp ≈ 50bp, 비용 30bp는 넘고 60bp는 못 넘는다.
  const sessions=separateWindows({gross:50});
  const lab=runEdgeLab({sessions,holdoutStart:day(275),costBps:30,minEvents:10,variants:[variants[0]]});
  assert.equal(lab.results[0].state,'killed');
  assert.equal(lab.results[0].round,3,lab.results[0].reason);
});

test('too many events per month are killed by the turnover cap',()=>{
  const sessions=separateWindows();
  const lab=runEdgeLab({sessions,holdoutStart:day(275),costBps:30,minEvents:10,variants:[variants[0]],maxEventsPerMonth:1});
  assert.equal(lab.results[0].round,6);
});

test('the multiple-testing hurdle rises with the number of variants',()=>{
  const sessions=build({days:120,names:5});
  const one=runEdgeLab({sessions,holdoutStart:day(80),costBps:30,variants:[variants[0]]});
  const many=runEdgeLab({sessions,holdoutStart:day(80),costBps:30});
  assert.ok(many.tHurdle>one.tHurdle);
  assert.equal(many.variantsTested,27);
  assert.throws(()=>runEdgeLab({sessions,holdoutStart:day(80),variants:[{volumeRatio:5,horizon:20,type:'pension'}]}),/type/);
});

test('names that fall far harder than the market in an unseen crash week are killed',()=>{
  const sessions=separateWindows({gross:800,crash:true});
  const lab=runEdgeLab({sessions,holdoutStart:day(275),costBps:30,minEvents:10,variants:[variants[0]],crashFloorBps:-300});
  assert.ok(lab.crashSessionsInHoldout>=5);
  assert.equal(lab.results[0].state,'killed');
  assert.equal(lab.results[0].round,5,lab.results[0].reason);assert.equal(lab.results[0].crashStatus,'failed');
  const calm=runEdgeLab({sessions:separateWindows({gross:800}),holdoutStart:day(275),costBps:30,
    minEvents:10,variants:[variants[0]],crashFloorBps:-300});
  assert.equal(calm.results[0].state,'survived',calm.results[0].reason);
});

test('events entered on the same day count as one market draw, and few days raise the t hurdle',()=>{
  // 하루 한 건이면 보통의 t와 같다.
  const x=[10,-5,20,8,-2,14];
  const m=x.reduce((a,b)=>a+b)/x.length,sd=Math.sqrt(x.reduce((a,b)=>a+(b-m)**2,0)/(x.length-1));
  const plain=clusteredT(x.map((netBps,index)=>({netBps,index})));
  assert.ok(Math.abs(plain.t-m/sd*Math.sqrt(x.length))<1e-9);
  assert.equal(plain.days,6);
  // 같은 날 같은 결과를 열 번 복사해도 근거가 늘지 않는다.
  const copied=clusteredT(x.flatMap((netBps,index)=>Array.from({length:10},()=>({netBps,index}))));
  assert.ok(Math.abs(copied.t-plain.t)<1e-9);
  assert.equal(copied.days,6);
  assert.equal(clusteredT([{netBps:5,index:1},{netBps:9,index:1}]).t,null);
  assert.equal(clusteredT([]).t,null);
  const lab=runEdgeLab({sessions:build({drift:(t,v)=>t==='institution'&&v>0.004?20:0}),holdoutStart:day(220),costBps:30,minEvents:10,variants});
  const inst=lab.results.find(r=>r.type==='institution');
  assert.equal(inst.hurdleT,Math.round(studentTInv(1-0.05/(2*2),inst.holdoutWindows-1)*100)/100);
  assert.ok(inst.hurdleT>lab.tHurdle);assert.ok(inst.holdoutWindows<inst.holdoutDays);assert.equal(inst.round,0);
  assert.ok(lab.holdoutEnd>lab.holdoutStart&&lab.holdoutSessions===200);
});

test('unusable files get a Korean reason instead of an internal error',()=>{
  for (const bad of [null,[],{},{holdoutStart:day(10)},'x'])
    assert.throws(()=>runEdgeLab(bad),error=>/[가-힣]/.test(error.message)&&!/undefined|null|reading/.test(error.message));
});

test('negative numbers in reasons use the same minus sign as the rest of the screen',()=>{
  const lab=runEdgeLab({sessions:build({drift:()=>-3}),holdoutStart:day(220),costBps:30,minEvents:10},{now:new Date('2026-12-09T00:00:00Z')});
  assert.ok(lab.results.every(r=>!/-\d/.test(r.reason)),lab.results.map(r=>r.reason).join('|'));
});

test('the morning report is dated in Korean time, not the previous UTC day',()=>{
  const lab=runEdgeLab({sessions:build({days:120,names:5}),holdoutStart:day(80),costBps:30,variants},{now:new Date('2026-12-08T22:30:00Z')});
  assert.equal(lab.reportDay,'2026-12-09');
  assert.match(edgeLabReport(lab),/아침 폐기 보고서 \(2026-12-09\)/);
});

test('invalid configured decision thresholds are rejected even when no event survives',()=>{
 const input={sessions:build({days:40,names:1}),holdoutStart:day(30),costBps:30,variants:[variants[0]]};
 for(const patch of [{minEvents:0},{minEvents:1.5},{costStress:-2},{costStress:0.5},{trimTop:-0.1},{trimTop:1},{crashBps:0},{maxEventsPerMonth:0},{familyAlpha:1},{familyAlpha:0}]){
  assert.throws(()=>runEdgeLab({...input,...patch}),/판정 기준/);
 }
});

test('custom stress and trim parameters are described truthfully in the saved report',()=>{
 const lab=runEdgeLab({sessions:build({days:40,names:1}),holdoutStart:day(30),costBps:30,variants:[variants[0]],costStress:3,trimTop:.2});
 assert.match(edgeLabReport(lab),/비용 스트레스 3배, 상위 20% 제외/);
});

test('crash coverage excludes training dates even when the rolling shock spans the boundary',()=>{
  const sessions=build({days:40,names:1});
  sessions.at(-1).marketClose=900;
  const lab=runEdgeLab({sessions,holdoutStart:day(39),costBps:30,variants:[variants[0]]});
  assert.equal(lab.holdoutSessions,1);
  assert.equal(lab.crashSessionsInHoldout,1);
  const wider=runEdgeLab({sessions,holdoutStart:day(35),costBps:30,variants:[variants[0]]});
  assert.equal(wider.crashSessionsInHoldout,5);
});

test('actual planted demo and legacy exports retain explicit unverified input provenance',async()=>{
  const {edgeLabDemoInput}=await import('../public/krx-edge-lab-demo.js');
  const {runFlowEventStudy}=await import('../public/krx-flow-events.js');
  const demo=edgeLabDemoInput(),lab=runEdgeLab(demo);
  assert.equal(lab.inputKind,'synthetic');
  assert.equal(lab.inputSource,demo.source);
  assert.match(lab.provenanceNotice,/실제 시장 성과나 실전 매매 근거가 아닙니다/);
  assert.match(edgeLabReport(lab),/가상 자료입니다.*실제 시장 성과/);
  assert.equal(JSON.parse(JSON.stringify(lab)).inputKind,'synthetic');
  const legacy=runEdgeLab({sessions:demo.sessions,holdoutStart:demo.holdoutStart,costBps:demo.costBps,variants:[variants[0]]});
  assert.equal(legacy.inputKind,'unknown-unverified');assert.match(edgeLabReport(legacy),/입력 출처·자료 종류가 확인되지 않았습니다/);
  const claimed=runEdgeLab({...demo,calendar:Object.fromEntries(demo.sessions.map(s=>[s.date,{open:'09:00',close:'15:30'}])),inputKind:'historical-unverified',source:'[claim](https://example.invalid)\n# fake',variants:[variants[0]]});
  assert.match(edgeLabReport(claimed),/독립적으로 확인하지 않았습니다/);
  assert.ok(!edgeLabReport(claimed).includes('\n# fake'));
  assert.ok(!edgeLabReport(claimed).includes('[claim](https://example.invalid)'));
  const flow=runFlowEventStudy({...demo,horizons:[5]});
  assert.equal(flow.inputKind,'synthetic');assert.equal(flow.inputSource,demo.source);
  assert.match(flow.provenanceNotice,/가상 자료/);
});

test('one busy entry month cannot hide behind quiet months in the turnover gate',()=>{
 const days=[];for(let i=0;days.length<150;i++){const d=new Date(Date.UTC(2020,0,1+i));if(![0,6].includes(d.getUTCDay()))days.push(d.toISOString().slice(0,10));}
 const sessions=days.map(date=>({date,marketClose:100,symbols:{}}));
 for(let k=0;k<16;k++){
   const symbol=String(900001+k),event=k<12?20+2*k:50+2*(k-12);
   for(let i=0;i<days.length;i++)sessions[i].symbols[symbol]={open:10000,close:i===event+1?10800+(k%4)*100:10000,volume:i===event?1000:100,marketCapKrw:1e9,netBuyKrw:{institution:i===event?(k<12?(k+1)*1e6:20e6):0,foreign:0,retail:0},halted:false,corporateAction:false};
 }
 const input={sessions,holdoutStart:days[45],costBps:20,minEvents:3,variants:[{volumeRatio:5,horizon:1,type:'institution'}]};
 const blocked=runEdgeLab({...input,maxEventsPerMonth:3});const bad=blocked.results[0];assert.equal(bad.state,'killed',bad.reason);assert.equal(bad.round,6);assert.equal(bad.holdoutN,4);assert.equal(bad.maxMonthEvents,4);assert.equal(bad.maxMonth,'2020-03');assert.equal(bad.averageEventsPer21Sessions,.8);assert.match(bad.reason,/2020-03.*4건.*3건/);
 const allowed=runEdgeLab({...input,maxEventsPerMonth:4});assert.equal(allowed.results[0].state,'survived',allowed.results[0].reason);assert.equal(allowed.results[0].maxMonthEvents,4);assert.match(edgeLabReport(allowed),/진입월 최대 4건.*21거래일 환산 평균 0.8건/);
});

test('a missing abnormal-volume signal cannot turn a known losing cohort into a surviving strategy',async()=>{
 const {runFlowEventStudy,collectFlowEvents}=await import('../public/krx-flow-events.js');
 const days=[];for(let i=0;days.length<150;i++){const d=new Date(Date.UTC(2020,0,1+i));if(![0,6].includes(d.getUTCDay()))days.push(d.toISOString().slice(0,10));}
 const sessions=days.map(date=>({date,marketClose:100,symbols:{}}));
 for(let k=0;k<18;k++){
   const symbol=String(900001+k),event=k<12?20+2*k:50+2*(k-12);
   for(let i=0;i<days.length;i++)sessions[i].symbols[symbol]={open:10000,close:i===event+1?(k===16?1000:k===17?10000:10800+(k%4)*100):10000,volume:i===event?1000:100,marketCapKrw:1e9,netBuyKrw:{institution:i===event?(k<12?(k+1)*1e6:k===17?1e6:20e6):0,foreign:0,retail:0},halted:false,corporateAction:false};
 }
 const input={sessions,holdoutStart:days[45],costBps:20,minEvents:3,horizons:[1],variants:[{volumeRatio:5,horizon:1,type:'institution'}]};
 const full=runEdgeLab(input);assert.equal(full.results[0].state,'killed');assert.equal(full.results[0].round,2);assert.equal(full.results[0].holdoutMeanBps,-1060);
 // Missing either the prior baseline volume or the losing spike's
 // current volume must not manufacture +930bp by deleting that event.
 for(const index of [57,58]){
  const gap=structuredClone(input);delete gap.sessions[index].symbols['900017'].volume;
  const lab=runEdgeLab(gap),flow=runFlowEventStudy(gap),cell=flow.cells.find(c=>c.period==='holdout'&&c.type==='institution');
  assert.equal(lab.results[0].state,'killed');assert.equal(lab.results[0].round,0);assert.deepEqual(lab.results[0].volumeCoverage,{discovery:0,holdout:1});assert.equal(lab.results[0].holdoutMeanBps,930);
  assert.deepEqual(flow.volumeCoverage,{discovery:0,holdout:1});assert.deepEqual(flow.signalCoverage,{discovery:0,holdout:0});assert.equal(cell.q4MinusQ1Bps,null);assert.equal(cell.Q4.meanBps,930);assert.equal(flow.verdicts[0].verdict,'insufficient');assert.match(flow.verdicts[0].reason,/거래량 급증 자격 근거 누락/);assert.match(edgeLabReport(lab),/거래량 급증 자격 근거 누락/);
 }
 const calendar={};for(let t=Date.parse(days[0]+'T00:00:00Z');t<=Date.parse(days.at(-1)+'T00:00:00Z');t+=86400000){const d=new Date(t);calendar[d.toISOString().slice(0,10)]=[0,6].includes(d.getUTCDay())?null:{open:'09:00',close:'15:30'};}
 const historical={...input,inputKind:'historical-unverified',calendar,source:'synthetic row-gap regression'};
 assert.equal(runEdgeLab(historical).results[0].holdoutMeanBps,-1060);assert.equal(runFlowEventStudy(historical).verdicts[0].verdict,'not-supported');
 for(const absent of [true,false]){
  const gap=structuredClone(historical);if(absent)delete gap.sessions[58].symbols['900017'];else gap.sessions[58].symbols['900017']=null;
  const lab=runEdgeLab(gap),flow=runFlowEventStudy(gap);assert.equal(lab.results[0].state,'killed');assert.equal(lab.results[0].round,0);assert.equal(lab.results[0].holdoutMeanBps,930);assert.deepEqual(flow.volumeCoverage,{discovery:0,holdout:1});assert.deepEqual(lab.results[0].volumeCoverage,{discovery:0,holdout:1});assert.equal(flow.verdicts[0].verdict,'insufficient');assert.equal(flow.cells.find(c=>c.period==='holdout'&&c.type==='institution').q4MinusQ1Bps,null);
 }
 const trailing=structuredClone(historical);for(let k=120;k<trailing.sessions.length;k++)delete trailing.sessions[k].symbols['900017'];assert.equal(runFlowEventStudy(trailing).volumeCoverage.holdout,0);
 trailing.sessions[120].symbols['900017']=null;assert.equal(runFlowEventStudy(trailing).volumeCoverage.holdout,1);
 const outOfWarmup=structuredClone(historical);for(let k=0;k<20;k++)delete outOfWarmup.sessions[k].symbols['900017'];assert.equal(runFlowEventStudy(outOfWarmup).volumeCoverage.discovery,0);
 const noSpike=structuredClone(input);delete noSpike.sessions[57].symbols['900017'].volume;noSpike.sessions[58].symbols['900017'].volume=100;assert.equal(runFlowEventStudy(noSpike).volumeCoverage.holdout,0);
 const halt=structuredClone(input);delete halt.sessions[57].symbols['900017'].volume;halt.sessions[57].symbols['900017'].halted=true;assert.equal(runFlowEventStudy(halt).volumeCoverage.holdout,0);
 const prelisting=structuredClone(input);for(let k=0;k<50;k++)delete prelisting.sessions[k].symbols['900017'];assert.equal(runFlowEventStudy(prelisting).volumeCoverage.holdout,0);
 const bad=structuredClone(input);delete bad.sessions[58].symbols['900017'].netBuyKrw;
 const lab=runEdgeLab(bad);assert.equal(lab.results[0].state,'killed');assert.equal(lab.results[0].round,0);assert.deepEqual(lab.results[0].signalCoverage,{discovery:0,holdout:1});assert.match(lab.results[0].reason,/수급 분류 근거 누락.*평가 1건/);assert.match(edgeLabReport(lab),/수급 분류 근거 누락/);
 const flow=runFlowEventStudy(bad);assert.equal(flow.missing['수급 분류 근거 미확인'],1);assert.ok(flow.verdicts.every(v=>v.verdict==='insufficient'));assert.deepEqual(flow.signalCoverage,{discovery:0,holdout:1});assert.equal(flow.cells.find(c=>c.period==='holdout'&&c.type==='institution').q4MinusQ1Bps,null);
 const training=structuredClone(input);training.sessions[20].symbols['900001'].marketCapKrw=0;assert.deepEqual(collectFlowEvents(training,{horizon:1}).signalCoverage,{discovery:1,holdout:0});assert.equal(runEdgeLab(training).results[0].round,0);
 const tie=structuredClone(input);tie.sessions[58].symbols['900017'].netBuyKrw={institution:2e7,foreign:2e7,retail:0};assert.deepEqual(runFlowEventStudy(tie).signalCoverage,{discovery:0,holdout:0});assert.equal(runFlowEventStudy(tie).events.tiedFlowExcluded,1);
 const zero=structuredClone(input);zero.sessions[58].symbols['900017'].netBuyKrw={institution:0,foreign:-1,retail:-2};assert.deepEqual(runFlowEventStudy(zero).signalCoverage,{discovery:0,holdout:0});
});

test('crash coverage distinguishes no crash, no overlap, observed pass and failure without upgrading calm evidence',()=>{
 const base=separateWindows(),input={holdoutStart:day(275),costBps:30,minEvents:10,variants:[variants[0]]};
 const calm=runEdgeLab({...input,sessions:base});assert.equal(calm.survived,1);assert.equal(calm.conditional,1);assert.match(edgeLabReport(calm),/폭락 미검증 조건부 1개/);assert.match(edgeLabReport(calm),/평가 구간 폭락 없음/);
 const late=separateWindows();late.at(-1).marketClose=900;
 const noOverlap=runEdgeLab({...input,sessions:late});assert.ok(noOverlap.crashSessionsInHoldout>0);assert.equal(noOverlap.results[0].crashReason,'no-overlap');assert.equal(noOverlap.conditional,1);assert.match(edgeLabReport(noOverlap),/폭락 겹침 사건 없음/);
 const observed=runEdgeLab({...input,sessions:separateWindows({gross:800,crash:true}),crashFloorBps:-10000});assert.equal(observed.results[0].state,'survived');assert.equal(observed.results[0].crashStatus,'passed');assert.equal(observed.fullyTested,1);assert.equal(observed.conditional,0);
});
