import test from 'node:test';
import assert from 'node:assert/strict';
import {annotateWatch} from '../lib/krx-auto.js';
import {buildRuleObservation} from '../lib/krx-fallback.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {importedFreshness,keepFlowRecord,noFlowRecords,parseFlowImport} from '../public/flow-observation.js';

const checkedAt='2026-12-04T00:30:00.000Z', quoteAt='2026-12-04T00:00:00.000Z';
const rows=[
  {symbol:'005930',name:'삼성전자',route:'skip',quoteAt,currentBps:800,reason:'초기 판정'},
  {symbol:'000660',name:'SK하이닉스',route:'skip',quoteAt,currentBps:800},
];
const result={version:1,market:'KRX',state:'complete',checkedAt,rows};
test('stored plan and free-form agent claims never activate graph execution stages',()=>{
  const data={...result,timings:[{name:'Fable',elapsedMs:40}],model:'Fable',rows:[
    {...rows[0],route:'debate',arguments:[{side:'Fable',note:'실행했다는 자유형 메모'}],
      votes:[{voter:'Fable',action:'hold',origins:[]}]},
    {...rows[1],route:'urgent',trigger:'news',newsAt:checkedAt},
  ]};
  const {record}=parseFlowImport(data);
  assert.deepEqual(record.rows.map(row=>row.nodes),[['data'],['data']]);
  assert.equal(record.rows[0].route,'debate');
  assert.match(record.rows[1].stop,/시세.*대기/);
  assert.equal(Object.hasOwn(record,'modelId'),false);
  assert.equal(Object.hasOwn(record,'cycleSeconds'),false);
});

test('actual runtime watch evidence marks only a responding symbol and keeps agent identity unproven',()=>{
  const observed=annotateWatch({draft:result},{symbols:rows.map(row=>row.symbol)},[
    {symbol:rows[0].symbol,thesis:'제품 수요',risk:'확인 필요',invalidation:'실적 반전'},
  ]);
  const artifact={...observed,modelReview:{requested:2,responded:1}};
  const {state,record}=parseFlowImport(artifact);
  assert.equal(state.observationOnly,true);
  assert.deepEqual(record.rows.map(row=>row.nodes),[['data','watch'],['data']]);
  assert.deepEqual(record.model,{requested:2,responded:1});
  assert.equal(record.rows[0].conditions,'실적 반전');
  assert.equal(parseFlowImport({...artifact,modelReview:{requested:2,responded:2}}).record.model,null);
  assert.ok(Object.isFrozen(record.rows[0].nodes));
  assert.ok(Object.isFrozen(record.rows[0].sources));
});

test('local rules cause, saved manual ledger time and automatic-cycle duration are distinct receipts',async()=>{
  const report={generatedAt:'2026-12-04T00:30:20.000Z',mode:'observe',counts:{fresh:2},cause:'예산 보호로 모델 검토를 중단'};
  const rules=parseFlowImport({...result,rows:rows.map(row=>({...row,quoteAt:checkedAt})),observationOnly:true,engine:'local-rules',ruleReport:report}).record;
  assert.deepEqual(rules.rows[0].nodes,['data','rulesDoc']);
  assert.equal(rules.rows[0].stop,report.cause);
  assert.equal(rules.generatedAt,report.generatedAt);
  const ledger=parseFlowImport({recordedAt:report.generatedAt,result}).record;
  assert.deepEqual(ledger.rows[0].nodes,['data','saved']);
  assert.equal(ledger.ledgerAt,report.generatedAt);
  assert.throws(()=>parseFlowImport({recordedAt:quoteAt,result}),/원장/);
  let tick=0;
  const {health}=await runKrxAutoCycle({
    checkMarket:()=>({mode:'closed'}),now:()=>new Date(Date.parse(checkedAt)+(tick++?12000:0)),
  });
  const parsed=parseFlowImport(health,{now:Date.parse(health.finishedAt)});
  assert.equal(parsed.state,null);
  assert.equal(parsed.record.cycleSeconds,12);
  assert.deepEqual(parsed.record.rows,[]);
  assert.deepEqual(parsed.record.nodes,[]);
  assert.match(parsed.record.status,/휴장/);
});

test('past KST dates stay importable with calendar age; same-time conflicts are not overwritten',()=>{
  const at='2026-12-04T14:59:59.000Z', now=Date.parse('2026-12-05T15:00:00Z');
  assert.equal(importedFreshness(at,now).status,'historical');
  assert.equal(importedFreshness(at,now).days,2);
  assert.match(importedFreshness(at,now).text,/지금 검증된 자료가 아닙니다/);
  assert.equal(importedFreshness(at,Date.parse(at)).status,'today');
  assert.equal(importedFreshness(at,Date.parse(at)-300).status,'future');
  const first=parseFlowImport(result).record;
  const second=parseFlowImport({...result,rows:[{...rows[0],reason:'다른 기록'},rows[1]]}).record;
  assert.equal(first.at,second.at);
  const stored=keepFlowRecord(keepFlowRecord(noFlowRecords,first),second);
  assert.deepEqual(stored,[second,first]);
  assert.equal(keepFlowRecord(stored,first),stored);
  assert.ok(Object.isFrozen(stored));
});

test('whole-book rules preserve a 9/10 sweep and distinguish urgent facts from a present but unverified row',()=>{
  const symbols=Array.from({length:10},(_,i)=>String(i+1).padStart(6,'0'));
  const at='2026-12-04T00:32:00.000Z', now=new Date('2026-12-04T00:34:00.000Z');
  const draft={version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:at,
    rows:symbols.map((symbol,i)=>({symbol,route:i<2?'urgent':'skip',quoteAt:at,
      ...(i<2?{trigger:'price'}:{}),currentBps:800}))};
  const packet={mode:'data',draft,portfolioBaseline:{version:1,source:'configured',symbols},
    facts:symbols.map(symbol=>({symbol,fresh:true})),daily:symbols.filter(symbol=>symbol!==symbols[1]).map(symbol=>({symbol,sessions:20}))};
  const rule=buildRuleObservation(packet,{now});
  const recordFor=artifact=>parseFlowImport(artifact,{now:+now}).record;
  const {holdingSweep,rows}=recordFor(rule);
  assert.equal(holdingSweep.expected,10);
  assert.equal(holdingSweep.verified,9);
  assert.equal(holdingSweep.complete,false);
  assert.deepEqual(holdingSweep.verifiedUrgent,[{symbol:symbols[0],trigger:'price'}]);
  assert.deepEqual(holdingSweep.unverified,[{symbol:symbols[1],reason:'완료 일봉 또는 자료 미확인'}]);
  assert.ok(rows.every(x=>x.nodes.every(n=>n==='data'||n==='rulesDoc')));
  assert.equal(parseFlowImport(rule,{now:+now-1}).record.holdingSweep,undefined);
  for (const patch of [
    {scope:'unanswered-model-symbols'},
    {portfolioSweep:{...rule.ruleReport.portfolioSweep,verified:10}},
    {holdingAlerts:{...rule.ruleReport.holdingAlerts,verifiedUrgent:[{symbol:symbols[1],trigger:'price'}]}},
  ]) assert.equal(recordFor({...rule,ruleReport:{...rule.ruleReport,...patch}}).holdingSweep,undefined);
  // An omitted holding must be readable even when it has no row to select in the graph.
  packet.draft.rows=packet.draft.rows.filter(row=>row.symbol!==symbols[1]);
  const missing=recordFor(buildRuleObservation(packet,{now}));
  assert.equal(missing.holdingSweep.verified,9);
  assert.deepEqual(missing.holdingSweep.unverified,[{symbol:symbols[1],reason:'목록에서 누락'}]);
  assert.ok(!missing.rows.some(row=>row.symbol===symbols[1]));
});

test('configured sweep cannot claim whole-book completion above the 100% portfolio budget',()=>{
  const symbols=['000001','000002','000003','000004'];
  const at='2026-12-04T00:32:00.000Z', now=new Date('2026-12-04T00:34:00.000Z');
  const packet=extra=>({mode:'data',draft:{version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:at,
    rows:symbols.map((symbol,i)=>({symbol,route:'skip',quoteAt:at,currentBps:2500+(i===3?extra:0)}))},
    portfolioBaseline:{version:1,source:'configured',symbols},
    facts:symbols.map(symbol=>({symbol,fresh:true})),daily:symbols.map(symbol=>({symbol,sessions:20}))});
  const valid=buildRuleObservation(packet(0),{now});
  assert.equal(valid.ruleReport.portfolioSweep.complete,true);
  assert.equal(parseFlowImport(valid,{now:+now}).record.holdingSweep.complete,true);
  const invalid=buildRuleObservation(packet(1),{now});
  assert.equal(invalid.ruleReport.portfolioSweep.complete,false);
  assert.equal(parseFlowImport(invalid,{now:+now}).record.holdingSweep.complete,false);
  const contradictory={...invalid,ruleReport:{...invalid.ruleReport,
    portfolioSweep:{...invalid.ruleReport.portfolioSweep,complete:true}}};
  assert.equal(parseFlowImport(contradictory,{now:+now}).record.holdingSweep,undefined);
});

test('rule receipts require a real generated timestamp and the exact fresh quote count',()=>{
 const at='2026-12-24T02:00:00.000Z',now=Date.parse('2026-12-24T02:05:00.000Z'),generatedAt='2026-12-24T02:01:00.000Z';
 const first={symbol:'900001',route:'skip',currentBps:800,quoteAt:at},second={symbol:'900002',route:'skip',currentBps:800,quoteAt:null};
 const fixture={version:1,market:'KRX',state:'complete',checkedAt:at,observationOnly:true,engine:'local-rules',rows:[first,second],
  ruleReport:{generatedAt,mode:'observe',counts:{fresh:1}}};
 const get=(patch={},report={})=>parseFlowImport({...fixture,...patch,ruleReport:{...fixture.ruleReport,...report}},{now}).record;
 assert.ok(get().rows[0].nodes.includes('rulesDoc'));
 for(const x of [
  get({}, {generatedAt:'2026-12-25T02:00:00.000Z'}),
  get({rows:[second]}, {counts:{fresh:1}}),
  get({}, {scope:'unanswered-model-symbols'}),
  get({rows:[{...first,quoteAt:'2026-12-24T02:01:00.000Z'}]}),
  get({rows:[{...first,quoteAt:'2026-12-24T01:31:00.000Z'}]}),
 ]) {assert.equal(x.generatedAt,null);assert.ok(x.rows.every(r=>!r.nodes.includes('rulesDoc')));}
 assert.ok(get({rows:[second]},{counts:{fresh:0}}).rows[0].nodes.includes('rulesDoc'));
 const partial=get({state:'error'},{mode:'stale',scope:'unanswered-model-symbols'});
 assert.equal(partial.ruleScope,'unanswered');assert.ok(partial.rows.every(r=>r.nodes.includes('rulesDoc')));
 assert.equal(get({state:'error',rows:[first]},{mode:'stale',scope:'unanswered-model-symbols'}).generatedAt,null);
 assert.equal(get({rows:[first]},{scope:'unanswered-model-symbols'}).ruleScope,'unanswered');
});

test('normalized example result and wrapped example ledger retain visible demo provenance',()=>{
 for(const input of [{...result,demo:true},{recordedAt:checkedAt,result:{...result,demo:true}}]){
   const {state,record}=parseFlowImport(input);assert.equal(state.demo,true);assert.equal(record.demo,true);assert.match(record.label,/예시/);assert.match(record.status,/실제 사용자 운용 기록이 아님/);
 }
 assert.equal(parseFlowImport(result).record.demo,undefined);
});
