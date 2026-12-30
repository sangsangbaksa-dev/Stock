import test from 'node:test';
import {isKrxSession} from '../public/krx-sessions.js';
const shiftTradingFixture=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const previousTradingFixture=d=>{do{d=shiftTradingFixture(d,-1);}while(!isKrxSession(d));return d;};
import assert from 'node:assert/strict';
import {alphaDecay,auditSamples} from '../public/krx-alpha-decay.js';

const sample=(entryDay,netBps)=>({entryDay,exitDay:entryDay,netBps});
const series=(prefix,n,base)=>Array.from({length:n},(_,i)=>sample(`${prefix}-${String(1+i%28).padStart(2,'0')}`,base+(i%5-2)*10));

test('a large pre-cutoff edge that vanishes afterwards is flagged',()=>{
  const out=alphaDecay([...series('2024-03',30,80),...series('2025-09',30,-5)],{cutoff:'2025-01-31'});
  assert.equal(out.verdict,'memorization-suspect');
  assert.ok(out.decayBps<0&&out.z<=-2);
});

test('an edge that persists after the cutoff is reported without claiming significance',()=>{
  const out=alphaDecay([...series('2024-03',30,40),...series('2025-09',30,38)],{cutoff:'2025-01-31'});
  assert.equal(out.verdict,'edge-persists');
});

test('too few scored decisions on either side stay insufficient',()=>{
  const out=alphaDecay([...series('2024-03',30,80),...series('2025-09',5,-5)],{cutoff:'2025-01-31'});
  assert.equal(out.verdict,'insufficient');
  assert.throws(()=>alphaDecay([],{cutoff:'2025/01/31'}),/기준일/);
});

test('audit samples read only scored rows from kr:audit output',()=>{
  const audit={rounds:[{rows:[
    {symbol:'005930',decision:'change',nextSessionOpen:{state:'scored',entryDay:'2025-02-03',netBps:12}},
    {symbol:'000660',decision:'hold',nextSessionOpen:{state:'pending'}},
    {symbol:'035420',decision:'change',nextSessionOpen:{state:'scored',netBps:4}},
  ]}]};
  assert.deepEqual(auditSamples(audit),[{symbol:'005930',decision:'change',entryDay:'2025-02-03',netBps:12,unverifiedWindow:true},{unverifiedWindow:true}]);
  assert.throws(()=>auditSamples({}),/kr:audit/);
});

test('twenty stocks exposed to one shared market window on each side cannot support an inference',()=>{
 const rounds=['2024-12-20','2025-02-03'].map((entryDay,j)=>({checkedAt:(j?'2025-01-31':'2024-12-19')+'T00:00:00Z',rows:Array.from({length:20},(_,i)=>({symbol:String(900001+i),decision:'change',nextSessionOpen:{state:'scored',entryDay,exitDay:j?'2025-02-07':'2024-12-24',netBps:(j?0:100)+(i%5-2)}}))}));
 const result=alphaDecay(auditSamples({rounds}),{cutoff:'2025-01-31'});
 assert.equal(result.before.n,20);assert.equal(result.after.n,20);
 assert.equal(result.before.windows,1);assert.equal(result.after.windows,1);
 assert.equal(result.verdict,'insufficient');assert.equal(result.z,undefined);
});
test('transitive overlaps, crossing-cutoff outcomes and legacy exit-less samples stay explicit',()=>{
 const rows=[{entryDay:'2024-12-01',exitDay:'2024-12-03',netBps:10},
 {entryDay:'2024-12-03',exitDay:'2024-12-06',netBps:20},
 {entryDay:'2024-12-06',exitDay:'2025-02-01',netBps:99},
 {entryDay:'2025-02-02',exitDay:'2025-02-03',netBps:1},
 {entryDay:'2025-02-09',netBps:30}];
 const out=alphaDecay(rows,{cutoff:'2025-01-31',minEach:2});
 assert.equal(out.before.n,2);assert.equal(out.before.windows,1);assert.equal(out.before.windowMeanBps,15);
 assert.equal(out.crossingExcluded,1);assert.equal(out.unverifiedWindows,1);
 assert.equal(out.after.n,2);assert.equal(out.after.windows,1);assert.equal(out.verdict,'insufficient');
 assert.throws(()=>alphaDecay([],{cutoff:'2025-02-30'}),/기준일/);
});

test('date-complete net-bp-only audit claims are descriptive and cannot trigger memorization inference',()=>{
 const rounds=Array.from({length:40},(_,i)=>{
  const entryDay=new Date(Date.UTC(2026,9,12+i*1)).toISOString().slice(0,10);
  const checkedAt=new Date(Date.UTC(2026,9,11+i,5)).toISOString();
  const netBps=(i<20?100:-10)+(i%5-2);
  return {checkedAt,rows:[{symbol:'900001',decision:'change',nextSessionOpen:{state:'scored',entryDay,exitDay:entryDay,netBps}}]};
 });
 const cutoff='2026-10-31',out=alphaDecay(auditSamples({rounds}),{cutoff});
 assert.equal(out.before.n,20);assert.equal(out.after.n,20);
 assert.equal(out.before.meanBps,100);assert.equal(out.after.meanBps,-10);
 assert.equal(out.unverifiedWindows,0);assert.equal(out.unverifiedEconomics,40);
 assert.equal(out.verdict,'insufficient');assert.equal(out.z,undefined);
 assert.match(out.reason,/시세.*비용/);
 const before=[],after=[];for(let d='2026-09-01';d<='2026-12-24';d=shiftTradingFixture(d,1))if(isKrxSession(d))(d<=cutoff?before:after).push(d);
 const dates=[...before.slice(-20),...after.slice(0,20)];
 const canonical=rounds.map((r,i)=>{const entryDay=dates[i],checkedAt=previousTradingFixture(entryDay)+'T05:00:00Z';
  return {...r,checkedAt,recordedAt:checkedAt,rows:r.rows.map(row=>{
   const s=row.nextSessionOpen,entryPrice=10000,exitPrice=10000+(s.netBps+10);
   return {...row,currentBps:0,comparisonBps:1000,horizonSessions:1,roundTripCostBps:10,
    nextSessionOpen:{...s,entryDay,exitDay:entryDay,entryAt:entryDay+'T00:00:00Z',exitAt:entryDay+'T06:30:00Z',entryPrice,exitPrice,portfolioBps:s.netBps*.1}};
  })};
 });
 const verified=alphaDecay(auditSamples({rounds:canonical}),{cutoff});
 assert.equal(verified.unverifiedEconomics,0);assert.equal(verified.verdict,'memorization-suspect');assert.ok(verified.z<=-2);
 const last=canonical[39],old={checkedAt:last.checkedAt,rows:[{symbol:'900001',decision:'change',nextSessionOpen:{state:'scored',entryDay:dates[39],exitDay:dates[39],netBps:rounds[39].rows[0].nextSessionOpen.netBps}}]};
 const mixed=alphaDecay(auditSamples({rounds:[...canonical.slice(0,39),old]}),{cutoff});
 assert.equal(mixed.unverifiedEconomics,1);assert.equal(mixed.verdict,'insufficient');
});

test('two constant economically verified cohorts have descriptive decay but no artificial z-score',async()=>{
 const {isKrxSession}=await import('../public/krx-sessions.js');
 const dates=[];for(let at=Date.UTC(2026,0,5);dates.length<40;at+=86400000){const d=new Date(at).toISOString().slice(0,10);if(isKrxSession(d))dates.push(d);}
 const fixture=(vary=false)=>({rounds:dates.map((entryDay,i)=>{
  const checkedAt=previousTradingFixture(entryDay)+'T06:00:00Z';
  const entryPrice=10000,exitPrice=(i<20?11001:10101)+(vary?i%3*10:0),netBps=(exitPrice/entryPrice-1)*10000-20;
  return {checkedAt,recordedAt:checkedAt,rows:[{symbol:'900001',decision:'change',currentBps:0,comparisonBps:1000,horizonSessions:1,roundTripCostBps:20,
    nextSessionOpen:{state:'scored',entryDay,exitDay:entryDay,entryAt:entryDay+'T00:00:00Z',exitAt:entryDay+'T06:30:00Z',entryPrice,exitPrice,netBps,portfolioBps:netBps*.1}}]};
 })});
 const cutoff=dates[19],out=alphaDecay(auditSamples(fixture()),{cutoff});
 assert.equal(out.unverifiedEconomics,0);assert.equal(out.unverifiedWindows,0);
 assert.equal(out.before.windows,20);assert.equal(out.after.windows,20);
 assert.equal(out.before.meanBps,981);assert.equal(out.after.meanBps,81);assert.equal(out.decayBps,-900);
 assert.equal(out.z,null);assert.equal(out.verdict,'insufficient');
 const varied=alphaDecay(auditSamples(fixture(true)),{cutoff});assert.equal(varied.verdict,'memorization-suspect');assert.ok(Number.isFinite(varied.z)&&varied.z<-2);
});

test('archived unscored outcomes cannot manufacture positive decision edge or forward persistence',async()=>{
 const {decisionEdge}=await import('../public/krx-quant-stats.js'),{normaliseAuditDecisions,threeStrike}=await import('../public/krx-three-strike.js');
 const make=(i,loss=false)=>{
  const at=new Date(Date.UTC(2024,0,1+i*7)),checkedAt=at.toISOString(),recordedAt=new Date(+at+60000).toISOString(),entryDay=new Date(+at+86400000).toISOString().slice(0,10),entryPrice=10000,exitPrice=loss?1000:10100+(i%5)*10,netBps=(exitPrice/entryPrice-1)*10000-10;
  return {checkedAt,recordedAt,rows:[{symbol:'900001',decision:'change',currentBps:0,comparisonBps:1000,horizonSessions:1,roundTripCostBps:10,nextSessionOpen:{state:'scored',entryDay,exitDay:entryDay,entryAt:entryDay+'T00:00:00Z',exitAt:entryDay+'T06:30:00Z',entryPrice,exitPrice,netBps,portfolioBps:netBps*.1}}]};
 };
 const good=Array.from({length:20},(_,i)=>make(i)),loss=make(20,true),missing=structuredClone(loss);missing.rows[0].nextSessionOpen={state:'unscored',code:'missing-daily-bar'};
 assert.equal(decisionEdge([...good,loss]).verdict,'edge-not-shown');
 const blocked=decisionEdge([...good,missing,structuredClone(missing)]);
 assert.equal(blocked.verdict,'incomplete-evidence');assert.equal(blocked.all.n,20);assert.equal(blocked.all.pValue,null);assert.equal(blocked.all.tStat,null);assert.equal(blocked.unresolvedOutcomes,1);assert.deepEqual(blocked.unresolvedReasons,{'missing-daily-bar':1});assert.equal(blocked.duplicates,1);
 assert.equal(threeStrike([...good,missing]).scored,20);assert.equal(threeStrike([...good,missing]).unresolvedOutcomes,1);
 const pending=structuredClone(loss);pending.rows[0].nextSessionOpen={state:'pending',code:'holding-horizon-not-complete'};assert.equal(decisionEdge([...good,pending]).verdict,'edge-observed');
 const unplanned={checkedAt:loss.checkedAt,recordedAt:loss.recordedAt,rows:[{symbol:'900001',decision:'skip',nextSessionOpen:{state:'unscored',code:'alternative-not-archived'}}]};assert.equal(decisionEdge([...good,unplanned]).verdict,'edge-observed');
 const absent=structuredClone(loss);delete absent.rows[0].nextSessionOpen;assert.equal(decisionEdge([...good,absent]).verdict,'incomplete-evidence');assert.deepEqual(normaliseAuditDecisions([absent]).unresolved.map(x=>x.reason),['basis-not-present']);
 const before=good,after=Array.from({length:20},(_,i)=>make(21+i)),bad=make(41,true),gap=structuredClone(bad);gap.rows[0].nextSessionOpen={state:'unscored',code:'missing-daily-bar'};
 const options={cutoff:'2024-05-20',minEach:20};assert.equal(alphaDecay(auditSamples({rounds:[...before,...after,bad]}),options).verdict,'no-forward-edge');
 const result=alphaDecay(auditSamples({rounds:[...before,...after,gap]}),options);assert.equal(result.verdict,'insufficient');assert.equal(result.after.n,20);assert.equal(result.unresolvedOutcomes,1);assert.equal(result.unverifiedWindows,0);assert.match(result.reason,/결과 근거가 누락/);
});
