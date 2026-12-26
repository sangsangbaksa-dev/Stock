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

function unknownWeightPacket(weight){
 const codes=['900001','900002','900003'],at='2026-12-24T02:00:00.000Z';
 return {mode:'full',portfolioBaseline:{version:1,source:'configured',symbols:[codes[0]]},draft:{version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:at,rows:codes.map((symbol,i)=>({symbol,sector:'가상',route:'skip',currentBps:[800,weight,0][i],quoteAt:at}))},facts:codes.map(symbol=>({symbol,fresh:true,move:.02})),daily:codes.map(symbol=>({symbol,sessions:30})),roundTripCostBps:Object.fromEntries(codes.map(s=>[s,20]))};
}
test('configured unknown extra weight cannot imply all holdings verified or provide review candidates',async()=>{
 const {planKrxPortfolio}=await import('../public/krx-sweep.js'),now=new Date('2026-12-24T02:02:00.000Z');
 const packet=unknownWeightPacket(null),plan=planKrxPortfolio(packet,now);assert.equal(plan.sweep.complete,false);
 assert.deepEqual([plan.ordinary,plan.urgent,plan.debate],[[],[],[]]);assert.match(plan.sweep.reason,/현재 비중이 확인되지/);
 const report=buildRuleObservation(packet,{now});assert.equal(report.ruleReport.holdings,null);assert.ok(report.ruleReport.alerts.some(x=>x.code==='holdings-unverified'));
 const imported=parseFlowImport(report,{now:+now}).record.holdingSweep;assert.equal(imported.complete,false);assert.deepEqual(imported.unknownWeights,['900002']);
 const old=structuredClone(report);old.ruleReport.portfolioSweep.complete=true;const downgraded=parseFlowImport(old,{now:+now}).record.holdingSweep;
 assert.equal(downgraded.complete,false);assert.deepEqual(downgraded.unknownWeights,['900002']);
 const good=unknownWeightPacket(0);assert.equal(planKrxPortfolio(good,now).sweep.complete,true);assert.equal(parseFlowImport(buildRuleObservation(good,{now}),{now:+now}).record.holdingSweep.complete,true);
 const paper=unknownWeightPacket(null);paper.portfolioBaseline={version:1,source:'paper',symbols:['900001']};paper.draft.rows.forEach(r=>r.currentBps=null);paper.paperBasket={holdings:[{symbol:'900001',paperBps:800}]};
 assert.equal(planKrxPortfolio(paper,now).sweep.complete,true);
});
const weightDriver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual mobile rule receipt distinguishes configured unknown weight from verified held roster',{skip:!weightDriver,timeout:40000},async t=>{
 const {chromium}=await import(weightDriver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());const {readFile}=await import('node:fs/promises');
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));const now=new Date('2026-12-24T02:02:00.000Z');await p.clock.setFixedTime(now);
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();const f=u.pathname==='/'?'/index.html':u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[f.split('.').at(-1)];const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/?view=flow');await p.waitForSelector('#desktop-file',{state:'attached'});
 const upload=raw=>p.locator('#desktop-file').setInputFiles({name:'synthetic-rule.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await upload(buildRuleObservation(unknownWeightPacket(null),{now}));
 await p.locator('.krx-records').evaluate(el=>el.open=true);
 const body=p.locator('.krx-records-body');await body.filter({hasText:'전체 비중 미확인 종목'}).waitFor();assert.match(await body.innerText(),/900002 · 보유 여부 확인 전 검토 보류/);assert.match(await body.innerText(),/전수 확인 미완료/);
 const next=unknownWeightPacket(0);next.draft.checkedAt='2026-12-24T02:01:00.000Z';const control=buildRuleObservation(next,{now});await upload(control);await p.waitForFunction(()=>document.querySelector('.krx-records-selectors select').options.length===2);await p.locator('.krx-records-selectors select').first().selectOption('0');await body.filter({hasText:'전수 확인 · 모델 실행이나 검토권 증명 아님'}).waitFor();assert.doesNotMatch(await body.innerText(),/전체 비중 미확인 종목/);assert.deepEqual(errors,[]);
});

test('scoped rule repair is flow evidence only and cannot replace whole-account site state even with invalid receipt',async()=>{
 const {readSiteFile}=await import('../public/site-data.js');
 const {buildRuleObservation}=await import('../lib/krx-fallback.js');
 const at='2026-12-24T01:00:00Z',now=new Date('2026-12-24T01:05:00Z');
 const rows=[2000,4000,2000].map((currentBps,i)=>({symbol:String(900001+i),sector:'가상 업종 '+i,route:'skip',quoteAt:at,currentBps}));
 const packet={draft:{version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:at,rows},daily:rows.map(r=>({symbol:r.symbol,sessions:25})),facts:rows.map(r=>({symbol:r.symbol,fresh:true})),issues:[],roundTripCostBps:Object.fromEntries(rows.map(r=>[r.symbol,20])),portfolioBaseline:{version:1,source:'configured',symbols:rows.map(r=>r.symbol)}};
 const full=buildRuleObservation(packet,{now}),subset=buildRuleObservation(packet,{now,symbols:['900001']});
 assert.ok(parseFlowImport(full,{now:+now}).state);assert.doesNotThrow(()=>readSiteFile(full,{now:+now}));
 const parsed=parseFlowImport(subset,{now:+now});assert.equal(parsed.state,null);assert.equal(parsed.record.ruleScope,'unanswered');assert.deepEqual(parsed.record.rows.map(r=>r.symbol),['900001']);
 assert.throws(()=>readSiteFile(subset,{now:+now}),/보유 기록이 없어요/);
 for(const report of [{...subset.ruleReport,counts:{fresh:9}},{...subset.ruleReport,scope:'other'},{...subset.ruleReport,generatedAt:'2026-12-24T01:06:00Z'}]){
  const input={...subset,ruleReport:report},bad=parseFlowImport(input,{now:+now});
  assert.equal(bad.state,null);assert.equal(bad.record.ruleScope,null);assert.match(bad.record.status,/범위 검증 미확인/);assert.throws(()=>readSiteFile(input,{now:+now}),/보유 기록/);
 }
 const stale=buildRuleObservation(packet,{now:new Date('2026-12-24T01:45:00Z'),symbols:['900001']});
 assert.equal(parseFlowImport(stale,{now:Date.parse('2026-12-24T01:45:00Z')}).state,null);
});

test('actual mobile scoped repair import keeps full cash, holdings and breach visible',{skip:!weightDriver,timeout:40000},async t=>{
 const {chromium}=await import(weightDriver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());const {readFile}=await import('node:fs/promises');
 const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));const now=new Date('2026-12-24T01:05:00Z');await p.clock.setFixedTime(now);
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();const f=u.pathname==='/'?'/index.html':u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[f.split('.').at(-1)];const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:''});});
 const at='2026-12-24T01:00:00Z',rows=[2000,4000,2000].map((currentBps,i)=>({symbol:String(900001+i),sector:'가상 업종 '+i,route:'skip',quoteAt:at,currentBps}));
 const packet={draft:{version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:at,rows},daily:rows.map(r=>({symbol:r.symbol,sessions:25})),facts:rows.map(r=>({symbol:r.symbol,fresh:true})),issues:[],roundTripCostBps:Object.fromEntries(rows.map(r=>[r.symbol,20])),portfolioBaseline:{version:1,source:'configured',symbols:rows.map(r=>r.symbol)}};
 const full=buildRuleObservation(packet,{now}),subset=buildRuleObservation(packet,{now,symbols:['900001']});
 await p.goto('https://desk.test/?view=latest-decision');await p.waitForSelector('#desktop-file',{state:'attached'});
 const upload=async raw=>{await p.locator('#desktop-file').setInputFiles({name:'synthetic-rule.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});await p.waitForFunction(()=>document.querySelector('#desktop-file').value==='');};
 const feedback=p.locator('#import-feedback'),totals=p.locator('#headroom-totals'),list=p.locator('#headroom-list');
 // Scoped-only first: no invented account totals.
 await upload(subset);await feedback.filter({hasText:'투자 현황은 그대로'}).waitFor({state:'attached'});
 assert.equal(await p.locator('#headroom').isVisible(),false);
 await upload(full);await totals.filter({hasText:'현금 20.0%'}).waitFor();assert.match(await totals.innerText(),/보유 3\s*\/\s*10/);assert.match(await list.innerText(),/900002 단일 종목 40.0%/);
 const before=[await totals.innerText(),await list.innerText()];
 await upload(subset);await feedback.filter({hasText:'투자 현황은 그대로'}).waitFor({state:'attached'});assert.deepEqual([await totals.innerText(),await list.innerText()],before);
 const malformed={...subset,ruleReport:{...subset.ruleReport,counts:{fresh:9}}};
 await upload(malformed);await feedback.filter({hasText:'투자 현황은 그대로'}).waitFor({state:'attached'});assert.deepEqual([await totals.innerText(),await list.innerText()],before);
 assert.deepEqual(errors,[]);
});
