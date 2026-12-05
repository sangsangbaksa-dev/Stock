import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {beginKrxDispatchProvenance} from '../lib/krx-dispatch-provenance.js';
import {annotateWatch} from '../lib/krx-auto.js';
import {normaliseKrxDispatchRecord} from '../public/krx-dispatch-record.js';
import {parseFlowImport} from '../public/flow-observation.js';
import {createFlowRecordsPanel} from '../public/flow-records-panel.js';

const stamp='2026-12-04T00:30:00.000Z', wall=Date.parse(stamp);
const hash=value=>createHash('sha256').update(JSON.stringify(value),'utf8').digest('hex');
const clocks=(offset=1452)=>{let elapsed=0,time=0;return {
  wall:()=>wall+250+(time++?offset:0),monotonic:()=>elapsed++?offset:0,
};};
const model='claude-opus-5-5';
const symbol='005930';
const reply=[{symbol,thesis:'검증',risk:'위험',invalidation:'취소'}];
const prompt={task:'읽기 전용 점검',rows:[{symbol,move:-.05,bars:[{t:stamp,o:100,c:95}],news:[]}]};
const trace=()=>beginKrxDispatchProvenance(model,prompt,clocks()).complete(reply);

test('local request digest covers exact serialized safe fields, excluding private context and memo echoes',()=>{
  const hidden='운영자 개인 메모';
  const projected={...prompt,operatorMemo:hidden,account:'비공개',rows:[
    {...prompt.rows[0],riskContext:{currentBps:991},previousHypothesis:{note:'제외'},broker:{position:7}},
  ]};
  const wrapped=beginKrxDispatchProvenance(model,projected,clocks());
  const response=wrapped.complete([{...reply[0],risk:'  확인 '+hidden+'  '}]);
  assert.equal(response.promptSha256,hash(prompt));
  assert.equal(response.replySha256,hash([{...reply[0],risk:'확인 [운용 메모 제외]'}]));
  assert.equal(response.elapsedMs,1452);
  assert.equal(response.startedAt,'2026-12-04T00:30:00.250Z');
  assert.equal(response.finishedAt,'2026-12-04T00:30:01.702Z');
  assert.equal(response.requestedModel,model);
  assert.doesNotMatch(JSON.stringify(response),/운영자|제외|비공개|position/);
  assert.notEqual(beginKrxDispatchProvenance(model,{...prompt,rows:[{...prompt.rows[0],move:-.04}]},clocks())
    .complete(reply).promptSha256,response.promptSha256);
  assert.throws(()=>wrapped.complete(reply),/이미 완료/);
});

test('empty receipt records only elapsed request/response time and cannot populate graph stages',()=>{
  const empty=beginKrxDispatchProvenance('claude-sonnet-5-5',prompt,clocks()).complete([]);
  assert.equal(empty.responseCount,0);
  assert.equal(empty.replySha256,hash([]));
  assert.throws(()=>parseFlowImport({...empty,operatorMemo:'private'},{now:wall+5000}),/형식/);
  assert.equal(normaliseKrxDispatchRecord({...empty,requestedModel:'Fable'}),null);
  assert.equal(normaliseKrxDispatchRecord({...empty,promptSha256:'wrong'}),null);
  const {state,record}=parseFlowImport(empty,{now:wall+5000});
  assert.equal(state,null);
  assert.deepEqual(record.rows,[]);
  assert.deepEqual(record.nodes,[]);
  assert.match(record.status,/응답 항목 없음/);
});

test('only connected watch evidence reveals requested model; plain or mismatching results cannot',()=>{
  const normal={version:1,market:'KRX',state:'complete',checkedAt:stamp,rows:[{symbol,route:'urgent',trigger:'price',quoteAt:stamp}]};
  const observed=annotateWatch({draft:normal},{symbols:[symbol]},reply);
  const dispatchTrace=trace();
  assert.equal(parseFlowImport({...normal,dispatchTrace}).record.dispatch,null);
  assert.equal(parseFlowImport({...observed,dispatchTrace}).record.dispatch,null);
  const watch={...observed,modelReview:{requested:1,responded:1},dispatchId:dispatchTrace.dispatchId,dispatchTrace};
  assert.equal(parseFlowImport(watch).record.dispatch.requestedModel,model);
  assert.equal(parseFlowImport({...watch,dispatchTrace:{...dispatchTrace,responseCount:0}}).record.dispatch,null);
  assert.equal(parseFlowImport({...watch,dispatchTrace:{...dispatchTrace,startedAt:'2026-12-04T00:00:00.000Z'}}).record.dispatch,null);
  assert.equal(parseFlowImport({...watch,dispatchTrace:{...dispatchTrace,finishedAt:'2026-12-04T00:36:00.000Z'}},{now:wall+6000}).record.dispatch,null);
  assert.equal(parseFlowImport({...watch,dispatchTrace:{...dispatchTrace,requestedModel:'claude-sonnet-5-5'}}).record.dispatch,null);
});

test('graph receipt labels the model as locally requested and not provider-verified',()=>{
  const doc={createElement(tag){return {tag,children:[],dataset:{},append(...args){this.children.push(...args)},
    replaceChildren(...args){this.children=args;},addEventListener(){},
  };}};
  let highlighted=null;
  const view=createFlowRecordsPanel(doc,nodes=>{highlighted=nodes;});
  view.update([parseFlowImport(trace(),{now:wall+5000}).record],wall+5000);
  const walk=node=>[node,...node.children.flatMap(walk)];
  const ui=walk(view.panel).map(node=>node.textContent||'').join(' ');
  assert.match(ui,/기록된 CLI 요청 모델 claude-opus-5-5 · 로컬 파일 기록, 서비스 확인 아님/);
  assert.match(ui,/Fable·배심 등 별도 단계의 실행·소요는 확인할 수 없습니다/);
  assert.deepEqual(highlighted,[]);
});

test('the attached CLI request must match the observed symbol route and cannot exceed its route cap',()=>{
  const checked={version:1,market:'KRX',state:'complete',checkedAt:stamp,
    rows:[{symbol,route:'skip',quoteAt:stamp}]};
  const ordinary=annotateWatch({draft:checked},{symbols:[symbol]},reply);
  const dispatchTrace=trace();
  const modelReview={requested:1,responded:1};
  const wrong=parseFlowImport({...ordinary,modelReview,dispatchId:dispatchTrace.dispatchId,dispatchTrace},{now:wall+6000}).record;
  assert.equal(wrong.dispatch,null);
  assert.deepEqual(wrong.rows[0].nodes,['data','watch']);
  assert.equal(normaliseKrxDispatchRecord({...dispatchTrace,responseCount:2}),null);
});
