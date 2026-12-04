import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFlowImport,keepFlowRecord,noFlowRecords} from '../public/flow-observation.js';
import {createFlowRecordsPanel} from '../public/flow-records-panel.js';

const at='2026-12-04T00:30:00.000Z', now=Date.parse(at)+4000;
const first='005930', returned='000660';
const watch=parseFlowImport({
  version:1,market:'KRX',state:'complete',checkedAt:at,observationOnly:true,
  modelReview:{requested:2,responded:1},dispatchTrace:{
    version:1,kind:'krx-auto-dispatch',requestedModel:'claude-sonnet-5-5',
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
