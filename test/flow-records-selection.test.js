import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFlowImport,keepFlowRecord,noFlowRecords} from '../public/flow-observation.js';
import {normaliseKrxHoldingSweep} from '../public/krx-holding-sweep-record.js';
import {buildRuleObservation} from '../lib/krx-fallback.js';
import {krxReviewPolicy} from '../public/trade-case.js';
import {createFlowRecordsPanel} from '../public/flow-records-panel.js';

const at='2026-12-04T00:30:00.000Z', now=Date.parse(at)+4000;
const first='005930', returned='000660';
const watch=parseFlowImport({
  version:1,market:'KRX',state:'complete',checkedAt:at,observationOnly:true,
  modelReview:{requested:2,responded:1},dispatchId:'a'.repeat(32),dispatchTrace:{
    version:2,dispatchId:'a'.repeat(32),kind:'krx-auto-dispatch',requestedModel:'claude-sonnet-5-5',
    startedAt:at,finishedAt:at,elapsedMs:100,responseCount:1,promptSha256:'a'.repeat(64),replySha256:'b'.repeat(64),
  },rows:[
    {symbol:first,route:'skip',quoteAt:at,reason:'기존 자료'},
    {symbol:returned,route:'skip',quoteAt:at,reason:'관찰 결과',invalidate:'무효화 조건',
      arguments:[{side:'자동 관찰의 반대 근거',note:'반대 근거'}]},
  ],
},{now}).record;
const empty=parseFlowImport({
  version:1,kind:'krx-auto-health',market:'KRX',source:'scheduled',state:'no-opinion',
  startedAt:at,finishedAt:at,modelReview:{requested:1,responded:0},
},{now}).record;
const doc={createElement(tag) {
  return {tag,children:[],events:{},dataset:{},
    append(...args){this.children.push(...args);},replaceChildren(...args){this.children=args;},
    addEventListener(name,listener){this.events[name]=listener;},
  };
}};
const walk=node=>[node,...node.children.flatMap(walk)];
const text=node=>walk(node).map(item=>item.textContent||'').join(' ');

test('partial watch prefers symbol evidence and a new receipt does not discard the viewed context',()=>{
  let marked;
  const view=createFlowRecordsPanel(doc,nodes=>{marked=nodes;});
  const initial=keepFlowRecord(noFlowRecords,watch);
  view.update(initial,now);
  const [round,symbol]=walk(view.panel).filter(node=>node.tag==='select');
  assert.equal(symbol.value,returned);
  assert.ok(marked.includes('watch'));
  assert.match(text(symbol),/000660 · 응답 기록 있음/);
  assert.match(text(symbol),/005930 · 응답 기록 없음/);
  symbol.value=first;
  symbol.events.change();
  assert.ok(!marked.includes('watch'));
  assert.match(text(view.panel),/이 종목이 요청에 포함됐는지는 확인할 수 없습니다/);
  view.update(keepFlowRecord(initial,empty),now);
  assert.equal(round.value,'1');
  assert.equal(symbol.value,first);
  assert.ok(!marked.includes('watch'));
  round.value='0';
  round.events.change();
  assert.equal(symbol.value,'');
  assert.deepEqual(marked,[]);
  assert.match(text(view.panel),/Claude가 관찰 의견을 남기지 않음/);
  round.value='1';
  round.events.change();
  assert.equal(symbol.value,returned);
  assert.ok(marked.includes('watch'));
});

const partialArtifact={
  version:1,market:'KRX',state:'complete',checkedAt:at,observationOnly:true,
  modelReview:{requested:2,responded:1},
  rows:[
    {symbol:first,route:'skip',quoteAt:at},
    {symbol:returned,route:'skip',quoteAt:at,reason:'응답',invalidate:'반례',arguments:[{side:'자동 관찰의 반대 근거',note:'반대'}]},
    {symbol:'035420',route:'skip',quoteAt:at},
  ],
  reviewScope:{packetHash:'a'.repeat(64),symbols:[first,returned],unansweredSymbols:[first]},
};
test('a consistent local scope distinguishes requested but unanswered from never requested',()=>{
  const {record}=parseFlowImport(partialArtifact,{now});
  assert.deepEqual(record.rows.map(row=>[row.symbol,row.requestStatus,row.response]),[
    [first,'requested',false],[returned,'requested',true],['035420','not-requested',false],
  ]);
  const view=createFlowRecordsPanel(doc,()=>{});
  view.update([record],now);
  const [,symbol]=walk(view.panel).filter(node=>node.tag==='select');
  assert.match(text(symbol),/005930 · 요청했으나 응답 없음/);
  assert.match(text(symbol),/035420 · 요청 대상 아님/);
  symbol.value=first;
  symbol.events.change();
  assert.match(text(view.panel),/파일상 요청 대상이지만 응답 기록 없음/);
});

test('scope mismatch preserves actual observations but never invents request membership',()=>{
  for(const scope of [
    undefined,
    {...partialArtifact.reviewScope,packetHash:'invalid'},
    {...partialArtifact.reviewScope,symbols:[first,first]},
    {...partialArtifact.reviewScope,symbols:[first,'111111']},
    {...partialArtifact.reviewScope,unansweredSymbols:[returned]},
  ]){
    const {record}=parseFlowImport({...partialArtifact,reviewScope:scope},{now});
    assert.deepEqual(record.rows.map(row=>row.requestStatus),[null,'requested',null]);
    assert.deepEqual(record.rows.map(row=>row.nodes),[['data'],['data','watch'],['data']]);
  }
});

test('same-time partial watch, scoped fallback, health and ledger do not mark another record’s stages',()=>{
  const partial=parseFlowImport(partialArtifact,{now}).record;
  const base={version:1,market:'KRX',state:'complete',checkedAt:at,
    rows:[{symbol:first,route:'skip',quoteAt:at}]};
  const fallback={...base,observationOnly:true,engine:'local-rules',
    ruleReport:{generatedAt:at,mode:'observe',counts:{fresh:1},scope:'unanswered-model-symbols',cause:'미응답 보완'}};
  const scoped=parseFlowImport(fallback,{now}).record;
  const whole=parseFlowImport({...fallback,ruleReport:{...fallback.ruleReport,scope:undefined}},{now}).record;
  const manual=parseFlowImport({recordedAt:at,result:base},{now}).record;
  const bad=parseFlowImport({...fallback,ruleReport:{...fallback.ruleReport,counts:{fresh:2}}},{now}).record;
  assert.equal(bad.ruleScope,null);
  assert.deepEqual(bad.rows[0].nodes,['data']);
  assert.equal(whole.ruleScope,null);
  assert.equal(scoped.ruleScope,'unanswered');
  let marked;
  const view=createFlowRecordsPanel(doc,nodes=>{marked=nodes;});
  view.update([partial,scoped,empty,manual,whole],now);
  const [round,symbol]=walk(view.panel).filter(node=>node.tag==='select');
  const expected=[
    [returned,['data','watch'],/종목의 자동 응답/],
    [first,['data','rulesDoc'],/보유 전체 점검이나 원래 요청과의 연결을 증명하지 않습니다/],
    ['',[],/Claude가 관찰 의견을 남기지 않음/],
    [first,['data','saved'],/원장 저장 시각/],
    [first,['data','rulesDoc'],/규칙 관찰 기록 있음/],
  ];
  for(const [i,[selected,nodes,caption]] of expected.entries()){
    round.value=String(i);
    round.events.change();
    assert.equal(symbol.value,selected);
    assert.deepEqual(marked,nodes);
    assert.match(text(view.panel),caption);
  }
});

const manualId='997777-1', packetHash='b'.repeat(64), archived='111111', retained='222222', unclaimed='333333';
const manualFixture={
  version:2,recordedAt:'2026-12-04T00:30:03.000Z',claimId:manualId,packetHash,
  claimedSymbols:[first,archived,retained],
  result:{version:1,market:'KRX',state:'complete',checkedAt:at,claimId:manualId,
    rows:[
      {symbol:unclaimed,route:'skip',quoteAt:at,currentBps:800},
      {symbol:retained,route:'skip',quoteAt:at,currentBps:800},
      {symbol:first,route:'debate',quoteAt:at,currentBps:800,targetBps:800},
      {symbol:archived,route:'skip',quoteAt:at,currentBps:800,
        auditAlternative:{origin:'krx:price:'+archived,reason:'모의 축소 대안',targetBps:600,horizonSessions:1,roundTripCostBps:20}},
    ]},
};

test('v2 manual ledger opens with only the in-scope explicit decisions marked; permission is not response',()=>{
  const {record,state}=parseFlowImport(manualFixture,{now});
  assert.equal(state.market,'KRX');
  assert.equal(record.kind,'ledger');
  assert.equal(record.ledgerAt,manualFixture.recordedAt);
  assert.match(record.status,/검토권 범위를 담은 수동 원장 파일 · 실행 확인 아님/);
  assert.deepEqual(record.rows.map(({symbol,ledgerScope,nodes,requestStatus,response})=>
    [symbol,ledgerScope,nodes,requestStatus,response]),[
    [unclaimed,'outside-claim',['data'],null,false],
    [retained,'claimed-reference',['data'],null,false],
    [first,'decision',['data','saved'],null,false],
    [archived,'decision',['data','saved'],null,false],
  ]);
  assert.ok(!JSON.stringify(record).includes(packetHash));
  assert.ok(!JSON.stringify(record).includes(manualId));
  assert.equal(record.model,null);
  assert.equal(record.dispatch,null);
  let marked;
  const view=createFlowRecordsPanel(doc,nodes=>{marked=nodes;},{clock:()=>now});
  view.update([record],now);
  const [,symbol]=walk(view.panel).filter(x=>x.tag==='select');
  assert.equal(symbol.value,first);
  assert.deepEqual(marked,['data','saved']);
  assert.match(text(view.panel),/원장 저장 시각.*원장 내 종목 범위 파일상 수동 판정 행/);
  for(const [ticker,label] of [[retained,/검토권 범위 안 · 별도 수동 판정 없음/],
    [unclaimed,/검토권 범위 밖 · 원장에 함께 저장된 목록 행/]]){
    symbol.value=ticker;
    symbol.events.change();
    assert.deepEqual(marked,['data']);
    assert.match(text(view.panel),label);
    assert.doesNotMatch(text(view.panel),/요청했으나 응답 없음|응답 기록 있음|실제 검증/);
  }
});

test('only a structurally consistent v2 manual receipt can mark scoped decisions',()=>{
  for(const change of [
    {version:3},{rawOperatorNote:'must-not-show'},{claimId:997777},
    {packetHash:'not-a-packet-hash'},{claimedSymbols:[]},{claimedSymbols:[first,first,archived]},
    {claimedSymbols:[first,archived,'888888']},{claimedSymbols:[first,retained]}, // Outside-scope explicit alternative.
    {result:{...manualFixture.result,claimId:'997777-2'}},
    {result:{...manualFixture.result,observationOnly:true,
      rows:manualFixture.result.rows.map(({targetBps,...row})=>({...row,route:'skip'}))}},
    {result:{...manualFixture.result,ruleBased:true}},
    {recordedAt:'2026-12-04T00:29:59.999Z'},
    {recordedAt:'2026-12-04T00:30:03Z'},
    {recordedAt:'2026-12-04T00:37:00.000Z'},
  ]) assert.throws(()=>parseFlowImport({...manualFixture,...change},{now}),/수동 판정 원장/);
  assert.throws(()=>parseFlowImport({...manualFixture,recordedAt:'2026-12-04T01:00:00.000Z'},
    {now:Date.parse('2026-12-04T01:01:00.000Z')}),/수동 판정 원장/);
  const noClaimField={...manualFixture.result};delete noClaimField.claimId;
  assert.equal(parseFlowImport({...manualFixture,result:noClaimField},{now}).record.kind,'ledger');
  const plain=parseFlowImport(manualFixture.result,{now}).record;
  const legacy=parseFlowImport({recordedAt:manualFixture.recordedAt,result:manualFixture.result},{now}).record;
  assert.equal(plain.kind,'result');
  assert.equal(plain.rows.some(row=>row.nodes.includes('saved')),false);
  assert.equal(legacy.kind,'ledger');
  assert.ok(legacy.rows.every(row=>row.nodes.includes('saved')&&!Object.hasOwn(row,'ledgerScope')));
});

const holdings=Array.from({length:10},(_,i)=>String(i+1).padStart(6,'0'));
const dangerous='000011';
const missing=holdings.at(-1);
const priceAlert=holdings[0], newsAlert=holdings[1];
function holdingRuleArtifact({absent=true, staleByFact=false}={}) {
  const roster=absent?holdings.slice(0,-1):holdings;
  const all=[...roster,dangerous];
  const draftRows=all.map(symbol=>({
    symbol,route:[priceAlert,newsAlert,dangerous,missing].includes(symbol)?'urgent':'skip',quoteAt:at,
    currentBps:symbol===dangerous?0:800,sector:'테스트',
    ...([priceAlert,dangerous,missing].includes(symbol)?{trigger:'price'}:
      symbol===newsAlert?{trigger:'news',newsAt:'2026-12-04T00:00:00.000Z'}:{}),
  }));
  const packet={
    draft:{version:1,market:'KRX',reviewPolicy:krxReviewPolicy,checkedAt:at,state:'complete',rows:draftRows},
    portfolioBaseline:{version:1,source:'configured',symbols:holdings},
    facts:all.map(symbol=>({symbol,fresh:!staleByFact||symbol!==missing})),
    daily:all.map(symbol=>({symbol,sessions:30})),
  };
  return buildRuleObservation(packet,{now:new Date(now)});
}

test('holding sweep from local rules preserves missing roster entries and independently verified urgent signals',()=>{
  const artifact=holdingRuleArtifact(), sweep=normaliseKrxHoldingSweep(artifact.ruleReport,artifact.rows,at);
  assert.deepEqual(sweep,{source:'configured',expected:10,verified:9,complete:false,allCash:false,
    unverified:[{symbol:missing,reason:'목록에서 누락'}],
    verifiedUrgent:[{symbol:priceAlert,trigger:'price'},{symbol:newsAlert,trigger:'news'}]});
  const receipt={...parseFlowImport(artifact,{now}).record,holdingSweep:sweep};
  const view=createFlowRecordsPanel(doc,nodes=>assert.ok(!nodes.includes('watch')&&!nodes.includes('saved')),{clock:()=>now});
  view.update([receipt],now);
  const [,symbol]=walk(view.panel).filter(node=>node.tag==='select');
  assert.match(text(view.panel),/9\/10종목 확인 · 전수 확인 미완료 · 모델 검토 보류/);
  assert.match(text(view.panel),/로컬 규칙에서 확인한 긴급 신호\s+000001 · 가격 000002 · 뉴스/);
  assert.match(text(view.panel),/보유 미확인 종목\s+000010 · 목록에서 누락/);
  assert.doesNotMatch(text(symbol),/000010/);
  assert.match(text(symbol),/000001 · 로컬 규칙이 확인한 긴급 신호/);
  symbol.value=dangerous;
  symbol.events.change();
  assert.match(text(view.panel),/종목 경로 긴급 후보 · 보유 긴급 확인 없음/);
  assert.doesNotMatch(text(view.panel),/확인된 긴급 신호 · 사람 검토 필요/);
});

test('holding sweep does not promote a timestamp-looking urgent row with unverified holding evidence',()=>{
  const artifact=holdingRuleArtifact({absent:false,staleByFact:true});
  assert.equal(artifact.rows.find(row=>row.symbol===missing).route,'urgent');
  const sweep=normaliseKrxHoldingSweep(artifact.ruleReport,artifact.rows,at);
  assert.deepEqual(sweep.unverified,[{symbol:missing,reason:'최신 완료 시세 미확인'}]);
  assert.equal(sweep.verifiedUrgent.some(item=>item.symbol===missing),false);
  const view=createFlowRecordsPanel(doc,()=>{},{clock:()=>now});
  view.update([{...parseFlowImport(artifact,{now}).record,holdingSweep:sweep}],now);
  const [,symbol]=walk(view.panel).filter(node=>node.tag==='select');
  assert.match(text(symbol),/000010 · 보유 자료 미확인/);
  symbol.value=missing;
  symbol.events.change();
  assert.match(text(view.panel),/정지·보류 이유 최신 완료 시세 미확인/);
  assert.doesNotMatch(text(view.panel),/확인된 긴급 신호 · 사람 검토 필요/);
});

test('holding sweep rejects scoped, stale, duplicate, inconsistent or invented metadata without trusting a raw reason',()=>{
  const {ruleReport,rows}=holdingRuleArtifact();
  for(const alter of [
    r=>{r.scope='unanswered-model-symbols';},
    r=>{r.mode='stale';},
    r=>{r.generatedAt='2026-12-04T01:00:00.000Z';},
    r=>{r.portfolioSweep.expected=11;},
    r=>{r.portfolioSweep.verified=10;},
    r=>{r.portfolioSweep.complete=true;},
    r=>{r.portfolioSweep.source='paper';},
    r=>{r.portfolioSweep.positions[0].symbol=missing;},
    r=>{r.portfolioSweep.positions.at(-1).reason='not a known reason';},
    r=>{r.holdingAlerts.unverified[0].symbol=dangerous;},
    r=>{r.holdingAlerts.verifiedUrgent[1].symbol=priceAlert;},
    r=>{r.holdingAlerts.verifiedUrgent[1].trigger='price';},
    r=>{r.holdingAlerts.verifiedUrgent.pop();},
  ]) {
    const broken=structuredClone(ruleReport);
    alter(broken);
    assert.equal(normaliseKrxHoldingSweep(broken,rows,at),null);
  }
  assert.equal(normaliseKrxHoldingSweep(ruleReport,rows.map(row=>row.symbol===priceAlert?{...row,
    quoteAt:{toString:null}}:row),at),null);
});
