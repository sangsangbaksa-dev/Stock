import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFlowImport} from '../public/flow-observation.js';
import {createFlowRecordsPanel} from '../public/flow-records-panel.js';

const at='2026-12-04T00:32:00.000Z',answer='000001',other='000002';
const dispatchId='c'.repeat(32);
const opus='claude-opus-5-5',sonnet='claude-sonnet-5-5';
function file({checkedAt=at,start=checkedAt,end=start,model=sonnet,route='skip',second,scoped=true}={}){
  const row={symbol:answer,route,quoteAt:checkedAt,reason:'fixture thesis',invalidate:'fixture condition',
    arguments:[{side:'자동 관찰의 반대 근거',note:'fixture risk'}],...(route==='urgent'?{trigger:'price'}:{})};
  return {version:1,market:'KRX',state:'complete',checkedAt,observationOnly:true,
    modelReview:{requested:second?2:1,responded:1},
    rows:[row,...(second?[{symbol:other,route:second,quoteAt:checkedAt,...(second==='urgent'?{trigger:'price'}:{})}]:[])],
    ...(second&&scoped?{reviewScope:{packetHash:'f'.repeat(64),symbols:[answer,other],unansweredSymbols:[other]}}:{}),
    dispatchId,dispatchTrace:{version:2,dispatchId,kind:'krx-auto-dispatch',requestedModel:model,startedAt:start,finishedAt:end,
      elapsedMs:Math.max(0,Date.parse(end)-Date.parse(start)),responseCount:1,promptSha256:'a'.repeat(64),replySha256:'b'.repeat(64)}};
}
function imported(input){
  return parseFlowImport(input,{now:Math.max(Date.parse(input.checkedAt),Date.parse(input.dispatchTrace.finishedAt))+1000}).record;
}
function remainsObservation(record){
  const row=record.rows.find(r=>r.symbol===answer);
  assert.deepEqual(row.nodes,['data','watch']);
  assert.equal(row.notes,'fixture thesis');
  assert.equal(row.response,true);
}
test('a trace must start in the packet’s absolute half-hour; a reply may finish in the next slot',()=>{
  for(const [checkedAt,next] of [[at,'2026-12-04T01:00:00.000Z'],
    ['2026-12-04T14:59:59.000Z','2026-12-04T15:00:00.000Z']]){ // KST midnight
    const prevMs=new Date(Date.parse(next)-1).toISOString();
    for(const [model,route] of [[sonnet,'skip'],[opus,'urgent']]){
      const valid=imported(file({checkedAt,start:prevMs,end:next,model,route}));
      assert.equal(valid.dispatch?.requestedModel,model);
      for(const start of [next,new Date(Date.parse(checkedAt)-1).toISOString()]){
        const rejected=imported(file({checkedAt,start,model,route}));
        assert.equal(rejected.dispatch,null);
        remainsObservation(rejected);
      }
    }
  }
});
test('a Sonnet attachment must match every known requested route, not just replies',()=>{
  const mixed=imported(file({second:'urgent'}));
  assert.equal(mixed.dispatch,null);
  remainsObservation(mixed);
  assert.deepEqual(mixed.rows.map(r=>r.requestStatus),['requested','requested']);
  assert.deepEqual(mixed.rows[1].nodes,['data']);
  assert.equal(imported(file({second:'skip'})).dispatch?.requestedModel,sonnet);
  const unknown=imported(file({second:'urgent',scoped:false}));
  assert.equal(unknown.rows[1].requestStatus,null);
  // With no known scope, membership cannot be inferred from the full roster.
  assert.equal(unknown.dispatch?.requestedModel,sonnet);
  assert.equal(imported(file({model:opus,route:'urgent'})).dispatch?.requestedModel,opus);
  assert.equal(imported(file({model:opus,route:'skip'})).dispatch,null);
});
test('an incompatible trace is absent from the playback panel, but its synthetic observation remains',()=>{
  const doc={createElement(){return {children:[],dataset:{},append(...args){this.children.push(...args);},
    replaceChildren(...args){this.children=args;},addEventListener(){}};}};
  const panel=createFlowRecordsPanel(doc,()=>{}),record=imported(file({second:'urgent'}));
  panel.update([record],Date.parse(at)+1000);
  const text=node=>[node.textContent,...(node.children||[]).map(text)].filter(Boolean).join(' ');
  assert.match(text(panel.panel),/fixture thesis/);
  assert.doesNotMatch(text(panel.panel),/기록된 CLI 요청 모델|claude-sonnet-5-5/);
});

test('a second genuine watch in the same slot cannot lend its request receipt',()=>{
  const first=file(), second=file();
  second.rows[0].symbol=other;
  second.dispatchId='d'.repeat(32);
  second.dispatchTrace={...second.dispatchTrace,dispatchId:second.dispatchId,promptSha256:'e'.repeat(64)};
  assert.equal(imported(first).dispatch.dispatchId,first.dispatchId);
  assert.equal(imported(second).dispatch.dispatchId,second.dispatchId);
  for(const rejected of [
    {...first,dispatchTrace:second.dispatchTrace},
    {...first,dispatchId:undefined},
    {...first,dispatchId:first.dispatchId.toUpperCase()},
    {...first,dispatchTrace:{...first.dispatchTrace,version:3}},
  ]) {
    const record=imported(rejected);
    assert.equal(record.dispatch,null);
    remainsObservation(record);
  }
});
test('legacy stand-alone CLI receipts open, but embedded legacy receipts stay unbound',()=>{
  const first=file();
  const {dispatchId,...old}=first.dispatchTrace;
  const receipt={...old,version:1};
  const standalone=parseFlowImport(receipt,{now:Date.parse(at)+1000}).record;
  assert.equal(standalone.dispatch.version,1);
  assert.deepEqual(standalone.nodes,[]);
  const record=imported({...first,dispatchTrace:receipt});
  assert.equal(record.dispatch,null);
  remainsObservation(record);
});


test('a responding full watch with request scope does not confuse other roster names with the submitted request',()=>{
  const watch=file({second:'skip',scoped:false});
  watch.modelReview={requested:1,responded:1};
  watch.reviewScope={packetProof:'f'.repeat(64),symbols:[answer],unansweredSymbols:[]};
  const matched=imported(watch);
  assert.ok(matched.dispatch);
  assert.deepEqual(matched.rows.map(x=>x.requestStatus),['requested','not-requested']);
  const mismatch=imported({...watch,reviewScope:{...watch.reviewScope,symbols:[other]}});
  assert.equal(mismatch.dispatch,null);
  assert.deepEqual(mismatch.rows.map(x=>x.requestStatus),['requested',null]);
  remainsObservation(mismatch);
});
