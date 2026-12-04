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
