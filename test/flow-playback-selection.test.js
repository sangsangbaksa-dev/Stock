import test from 'node:test';
import assert from 'node:assert/strict';
import {createFlowRecordsPanel} from '../public/flow-records-panel.js';
import {krxFlowLinkConditions,krxFlowNodes,updateFlow} from '../public/flow.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {parseFlowImport} from '../public/flow-observation.js';

const fixedNow=Date.parse('2026-12-04T06:00:00.000Z');
const mock=(tag)=>({tag,children:[],dataset:{},listeners:{},textContent:'',value:'',
  addEventListener(key,fn){this.listeners[key]=fn;},
  append(...nodes){this.children.push(...nodes);},
  replaceChildren(...nodes){this.children=nodes;},
});
const all=node=>[node,...(node.children??[]).flatMap(all)];
const watch=(at,symbol)=>({label:'자동 관찰',kind:'watch',at,status:'응답 기록',
  rows:[{symbol,route:'debate',sources:[],response:true,requestStatus:'requested',nodes:['data','watch']}],nodes:[]});
const blocked=(at)=>parseFlowImport({version:1,kind:'krx-auto-health',market:'KRX',source:'scheduled',
  state:'feed-blocked',startedAt:at,finishedAt:at},{now:fixedNow}).record;

test('the selected historical run drives both badge and highlights, not the newest result',()=>{
  const observed=watch('2026-12-04T05:32:00.000Z','005930');
  const old=blocked('2026-12-03T05:32:00.000Z');
  const samples=[],view=createFlowRecordsPanel({createElement:mock},(nodes,badge)=>samples.push({nodes,badge}),
    {clock:()=>fixedNow});
  view.update([observed,old]);
  assert.match(samples.at(-1).badge.label,/오늘 파일 · 자동 관찰/);
  assert.match(samples.at(-1).badge.detail,/선택 종목 005930/);
  assert.deepEqual(samples.at(-1).nodes,['data','watch']);
  const [round]=all(view.panel).filter(el=>el.tag==='select');
  round.value='1';
  round.listeners.change();
  assert.equal(samples.at(-1).badge.label,'과거 파일 · 자동 점검 상태');
  assert.match(samples.at(-1).badge.detail,/종목 연결 근거 없음/);
  assert.deepEqual(samples.at(-1).nodes,[]);
  view.update([watch('2026-12-04T05:59:00.000Z','000660'),structuredClone(observed),structuredClone(old)]);
  assert.equal(round.value,'2');
  assert.equal(samples.at(-1).badge.label,'과거 파일 · 자동 점검 상태');
  assert.deepEqual(samples.at(-1).nodes,[]);
  view.update([]);
  assert.equal(samples.at(-1).badge.label,'한국장 · 실행 구조');
  assert.deepEqual(samples.at(-1).nodes,[]);
});

test('the same selected file ages across the KST date boundary without becoming live or repointing scope',()=>{
  let now=Date.parse('2026-12-04T14:59:00Z');
  const stock=watch('2026-12-04T14:58:00.000Z','005930');
  const calls=[],view=createFlowRecordsPanel({createElement:mock},(nodes,badge)=>calls.push({nodes,badge}),
    {clock:()=>now});
  const records=[stock];
  view.update(records);
  assert.equal(calls.at(-1).badge.freshness,'today');
  now+=120000;
  view.update(records);
  assert.equal(calls.at(-1).badge.freshness,'historical');
  assert.match(calls.at(-1).badge.detail,/선택 종목 005930/);
  assert.deepEqual(calls.at(-1).nodes,['data','watch']);
});

test('advertised fallback distinguishes a model error from a validated unanswered subset',async()=>{
  const captured=[];
  const rulesOnly=(file,options)=>{captured.push({file,options});return {mode:'observe'};};
  const options={file:'fixture.json',rulesOnly,now:()=>new Date(fixedNow)};
  await runKrxAutoCycle({...options,runClaude:async()=>{throw Error('simulated error');}});
  await runKrxAutoCycle({...options,runClaude:async()=>({mode:'partial-watch',
    modelReview:{requested:2,responded:1},symbols:['005930','000660'],unansweredSymbols:['000660']})});
  assert.equal(captured[0].file,'fixture.json');
  assert.equal(captured[0].options.symbols,undefined);
  assert.deepEqual(captured[1].options.symbols,['000660']);
  assert.match(krxFlowNodes.data.detail,/자동 이용 조건을 확인/);
  for(const key of ['sonnet:rules','opus:rules']){
    assert.match(krxFlowLinkConditions[key],/원본 점검 범위/);
    assert.match(krxFlowLinkConditions[key],/검증된 미응답은 해당 요청 종목만/);
  }
});

test('actual KRX graph does not overwrite the historical selection badge with the current desktop snapshot',testContext=>{
  testContext.mock.method(Date,'now',()=>fixedNow);
  const docNode=tag=>({...mock(tag),offsetWidth:390,clientWidth:390,clientHeight:600,
    attributes:new Map(),style:{setProperty(){},removeProperty(){}},classList:{add(){}},
    setAttribute(k,v){this.attributes.set(k,String(v));},
    getAttribute(k){return this.attributes.get(k)??null;},
    removeAttribute(k){this.attributes.delete(k);},
  });
  const graph=docNode('div'),details=docNode('div'),badge=docNode('span'),legend=docNode('div');
  graph.parentElement={querySelector:selector=>selector==='.flow-legend'?legend:null,
    style:{setProperty(){},removeProperty(){}}};
  const oldDoc=globalThis.document;
  globalThis.document={createElement:docNode,createElementNS:(_,tag)=>docNode(tag),
    querySelector:()=>null,
    getElementById:id=>({'flow-map':graph,'flow-details':details,'flow-state':badge})[id]};
  try{
    const observed=watch(new Date(fixedNow-60000).toISOString(),'005930');
    const old=blocked('2026-12-03T05:32:00.000Z'),records=[observed,old];
    const latestOtherLayer={state:'complete',observationOnly:false,ruleBased:false,records};
    const snapshot={publication:{at:observed.at}};
    updateFlow('desktop',snapshot,'KRX',latestOtherLayer);
    assert.match(badge.textContent,/오늘 파일 · 자동 관찰/);
    const nodes=()=>all(graph).filter(node=>node.dataset?.recorded==='true').map(node=>node.dataset.flowNode).sort();
    assert.deepEqual(nodes(),['data','watch']);
    const [round]=all(graph).filter(node=>node.tag==='select');
    round.value='1';
    round.listeners.change();
    updateFlow('desktop',snapshot,'KRX',latestOtherLayer);
    assert.equal(badge.textContent,'과거 파일 · 자동 점검 상태');
    assert.equal(badge.dataset.evidenceFreshness,'historical');
    assert.match(badge.title,/종목 연결 근거 없음/);
    assert.deepEqual(nodes(),[]);
  }finally{
    if(oldDoc===undefined)delete globalThis.document;
    else globalThis.document=oldDoc;
  }
});
