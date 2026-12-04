import test from 'node:test';
import assert from 'node:assert/strict';
import {krxFlowNodes,krxFlowRoutes,updateFlow} from '../public/flow.js';
import {krxBudgetCaps} from '../public/krx-budget.js';

test('KRX graph keeps ordinary/urgent Claude and rules-only lanes separate from approved manual checks',()=>{
  assert.deepEqual(krxFlowRoutes.shared,['data','gate']);
  assert.deepEqual(krxFlowRoutes.automatic,[['sonnet'],['opus']]);
  assert.deepEqual(krxFlowRoutes.watch,['watch']);
  assert.deepEqual(krxFlowRoutes.rules,['rules','rulesDoc']);
  assert.deepEqual(krxFlowRoutes.reserve,['reserve']);
  assert.deepEqual(krxFlowRoutes.manual,[['triage','jury'],['risk']]);
  assert.deepEqual(krxFlowRoutes.final,['fable','validate','report']);
  assert.equal(krxFlowNodes.sonnet.tag,'Sonnet');
  assert.equal(krxFlowNodes.opus.tag,'Opus');
  assert.match(krxFlowNodes.sonnet.detail,new RegExp('최대 '+krxBudgetCaps.full+'회'));
  assert.match(krxFlowNodes.opus.detail,new RegExp('최대 '+krxBudgetCaps.urgent+'회'));
  assert.match(krxFlowNodes.watch.detail,/목표 비중도, 독립 배심 표도, 주문도 만들지 않습니다/);
  assert.match(krxFlowNodes.rules.detail,/추가 결제나 API, 다른 계정으로 전환하지 않습니다/);
  assert.equal(krxFlowNodes.fable.tag,'Fable');
  assert.equal(krxFlowNodes.report.label,'선택: 최종 보고');
});

function mockElement(tag) {
  return {tag,children:[],attributes:{},dataset:{},events:{},parentElement:null,
    classList:{add(){}}, style:{setProperty(){}}, getBoundingClientRect(){return {width:0}},
    append(...nodes){for (const node of nodes) {
      if (node.parentElement) node.parentElement.children=node.parentElement.children.filter(x=>x!==node);
      node.parentElement=this; this.children.push(node);
    }},
    replaceChildren(...nodes){for(const node of this.children)node.parentElement=null;this.children=[];this.append(...nodes)},
    setAttribute(name,value){this.attributes[name]=value},
    addEventListener(name,fn){this.events[name]=fn},
    querySelector(selector){return selector.startsWith('.')?this.children.find(n=>n.className===selector.slice(1)):null}
  };
}
const flatten=node=>[node,...node.children.flatMap(flatten)];
test('KRX graph renders all role buttons and expands nearby details without fabricating execution',t=>{
  const graph=mockElement('map'),details=mockElement('detail'),badge=mockElement('badge'),legend=mockElement('legend');
  legend.className='flow-legend';
  const board=mockElement('board');
  board.append(graph,legend,details);
  const ids={'flow-map':graph,'flow-details':details,'flow-state':badge};
  const before=globalThis.document, priorObserver=globalThis.ResizeObserver;
  let disconnected=0;
  globalThis.document={createElement:mockElement,createElementNS:(_ns,tag)=>mockElement(tag),getElementById:id=>ids[id]};
  globalThis.ResizeObserver=class {observe(){} disconnect(){disconnected++}};
  t.after(()=>{
    if(before)globalThis.document=before;else delete globalThis.document;
    if(priorObserver)globalThis.ResizeObserver=priorObserver;else delete globalThis.ResizeObserver;
  });
  updateFlow('setup',null,'KRX');
  assert.equal(graph.dataset.flowMarket,'KRX');
  assert.equal(badge.textContent,'한국장 · 실행 구조');
  assert.ok(details.hidden);
  const rendered=flatten(graph);
  assert.equal(rendered.filter(n=>n.tag==='button').length,Object.keys(krxFlowNodes).length);
  const risk=rendered.find(n=>n.dataset.flowNode==='risk');
  activate(risk);
  assert.equal(risk.attributes['aria-expanded'],'true');
  assert.equal(details.parentElement,risk.parentElement);
  assert.equal(details.hidden,false);
  assert.match(details.children[1].textContent,/토론·배심은 생략/);
  updateFlow('desktop',{scans:[{id:'risk',status:'ok'}]},'KRX');
  assert.equal(badge.textContent,'한국장 · 실행 구조');
  assert.equal(risk.attributes['aria-expanded'],'true');
  activate(risk);
  assert.equal(details.hidden,true);
  assert.match(flatten(graph).find(n=>n.attributes['aria-label']==='실주문 안내').children[1].textContent,/직접 제출/);
  updateFlow('desktop',null,'US');
  assert.equal(graph.dataset.flowMarket,'US');
  assert.equal(details.parentElement,board);
  assert.equal(graph.children.find(n=>n.dataset.stage==='market').children[0].textContent,'Alpaca IEX');
  updateFlow('desktop',null,'KRX');
  assert.equal(graph.dataset.flowMarket,'KRX');
  assert.equal(disconnected,1);
  assert.equal(flatten(graph).filter(n=>n.tag==='button').length,Object.keys(krxFlowNodes).length);
  function activate(button){button.events.click();}
});
