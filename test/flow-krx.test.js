import test from 'node:test';
import assert from 'node:assert/strict';
import {krxFlowNodes,krxFlowRoutes,updateFlow} from '../public/flow.js';
import {dailyUsage,krxSlotCaps} from '../public/krx-budget.js';
import {maxKrxDebates,maxKrxHoldings} from '../public/krx-sweep.js';

test('KRX graph keeps ordinary/urgent Claude and rules-only lanes separate from approved manual checks',()=>{
  assert.deepEqual(krxFlowRoutes.shared,['data','gate']);
  assert.deepEqual(krxFlowRoutes.automatic,[['sonnet'],['opus']]);
  assert.deepEqual(krxFlowRoutes.watch,['watch']);
  assert.deepEqual(krxFlowRoutes.rules,['rules','rulesDoc']);
  assert.deepEqual(krxFlowRoutes.reserve,['reserve']);
  assert.deepEqual(krxFlowRoutes.manual,[['triage','debate','jury'],['risk']]);
  assert.deepEqual(krxFlowRoutes.decision,[['fable'],['hold']]);
  assert.deepEqual(krxFlowRoutes.final,['validate']);
  assert.deepEqual(krxFlowRoutes.outcomes,[['saved'],['rejected']]);
  assert.deepEqual(krxFlowRoutes.optional,['report']);
  assert.deepEqual(krxFlowNodes.reserve.action,[
    'npm run kr:claim -- full "점검파일.json"',
    'npm run kr:claim -- urgent "점검파일.json"'
  ]);
  assert.equal(krxFlowNodes.sonnet.tag,'Sonnet');
  assert.equal(krxFlowNodes.opus.tag,'Opus');
  const slotLimit='30분 구간 상한 일반 '+krxSlotCaps.full+'회 / 긴급 '+krxSlotCaps.urgent+'회';
  assert.ok(krxFlowNodes.sonnet.detail.includes(slotLimit));
  assert.ok(krxFlowNodes.opus.detail.includes(slotLimit));
  assert.match(krxFlowNodes.sonnet.detail,/실제 부여 횟수는 .*더 적을 수 있습니다/);
  assert.match(krxFlowNodes.opus.detail,/예약 자동 실행은 일반과 긴급을 합쳐 구간당 최대 한 번/);
  assert.ok(krxFlowNodes.reserve.detail.includes(slotLimit));
  assert.match(krxFlowNodes.reserve.detail,/하나씩 순차로.*종료 뒤 실제 \/usage를 갱신/);
  assert.match(krxFlowNodes.reserve.detail,/중복 실행하거나 지난 구간을 소급 실행하지 않습니다/);
  assert.ok(krxFlowNodes.reserve.detail.includes('주간 한도의 '+(dailyUsage.cap/100)+'% 보호 한도'));
  assert.match(krxFlowNodes.watch.detail,/목표 비중도, 독립 배심 표도, 주문도 만들지 않습니다/);
  assert.match(krxFlowNodes.rules.detail,/추가 결제나 API, 다른 계정으로 전환하지 않습니다/);
  assert.equal(krxFlowNodes.fable.tag,'Fable');
  assert.match(krxFlowNodes.gate.detail,new RegExp('기존 보유 전체.*최대 '+maxKrxHoldings+'종목'));
  assert.match(krxFlowNodes.gate.detail,/누락되거나.*모델을 호출하지 않습니다/);
  assert.equal(krxFlowNodes.triage.summary,'토론 후보 0~'+maxKrxDebates+'종목');
  assert.match(krxFlowNodes.triage.detail,/후보가 0종목이면 토론·배심과 후속 모델 호출을 생략/);
  assert.match(krxFlowNodes.opus.detail,/토론·배심은 생략.*같은 신호를 일반 경로로 넘기지 않습니다/);
  assert.match(krxFlowNodes.risk.detail,/최대 한 종목을 독립 경로.*일반 경로로 넘기지 않습니다/);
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
  const shortcuts=rendered.find(n=>n.className==='krx-flow-shortcuts');
  assert.equal(shortcuts.attributes['aria-label'],'연결도 구간 바로가기');
  assert.deepEqual(shortcuts.children.slice(0,4).map(link=>link.href),
    ['#krx-flow-common','#krx-flow-auto','#krx-flow-rules','#krx-flow-manual']);
  for(const {href} of shortcuts.children.slice(0,4)) {
    assert.equal(rendered.filter(n=>n.id===href.slice(1)).length,1);
    assert.equal(rendered.find(n=>n.id===href.slice(1)).tabIndex,-1);
  }
  const common=rendered.find(n=>n.className==='krx-flow-common');
  const laneGroup=rendered.find(n=>n.className==='krx-flow-lanes');
  assert.equal(laneGroup.attributes['aria-labelledby'],'krx-flow-route-switch');
  assert.equal(rendered.find(n=>n.id==='krx-flow-route-switch').textContent,'보유 전체 점검 후 경로 선택');
  assert.match(flatten(laneGroup.children[0]).find(n=>n.className==='krx-flow-stop').textContent,/일반 관찰로 넘기지 않고 모델 없이/);
  assert.match(flatten(laneGroup.children[0]).find(n=>n.className==='krx-flow-rule').textContent,/예약 자동 실행은.*구간당 최대 1회/);
  assert.match(flatten(laneGroup.children[2]).find(n=>n.className==='krx-flow-rule').textContent,/하나씩 순차 검토.*실제 사용량 갱신/);
  assert.deepEqual(laneGroup.children.map(n=>n.dataset.lane),['auto','rules','manual']);
  assert.deepEqual(flatten(common).filter(n=>n.dataset.flowNode).map(n=>n.dataset.flowNode),['data','gate']);
  assert.deepEqual(laneGroup.children.map(lane=>flatten(lane).filter(n=>n.dataset.flowNode).map(n=>n.dataset.flowNode)),[
    ['sonnet','opus','watch'],
    ['rules','rulesDoc'],
    ['reserve','triage','debate','jury','risk','fable','hold','validate','saved','rejected'],
  ]);
  const optional=rendered.find(n=>n.className==='krx-flow-optional');
  assert.ok(!flatten(laneGroup).includes(optional));
  assert.deepEqual(flatten(optional).filter(n=>n.dataset.flowNode).map(n=>n.dataset.flowNode),['report']);
  const risk=rendered.find(n=>n.dataset.flowNode==='risk');
  const gate=rendered.find(n=>n.dataset.flowNode==='gate');
  const riskPanel=risk.parentElement.children[1],gatePanel=gate.parentElement.children[1];
  const buttons=rendered.filter(n=>n.dataset.flowNode);
  assert.equal(new Set(buttons.map(n=>n.attributes['aria-controls'])).size,buttons.length);
  assert.equal(risk.attributes['aria-controls'],riskPanel.id);
  activate(risk);
  assert.equal(risk.attributes['aria-expanded'],'true');
  assert.equal(riskPanel.hidden,false);
  assert.match(riskPanel.children[0].textContent,/토론·배심은 생략/);
  updateFlow('desktop',{scans:[{id:'risk',status:'ok'}]},'KRX');
  assert.equal(badge.textContent,'한국장 · 실행 구조');
  assert.equal(risk.attributes['aria-expanded'],'true');
  for (const [imported,label] of [
    [{state:'complete',observationOnly:true,ruleBased:true},'규칙 관찰'],
    [{state:'complete',observationOnly:true},'비중 변경 없는 관찰'],
    [{state:'complete'},'모의 분석'],
    [{state:'error',observationOnly:true,ruleBased:true},'점검 실패'],
  ]) {
    updateFlow('desktop',{},'KRX',imported);
    assert.equal(badge.textContent,'불러온 기록: '+label);
    assert.equal(risk.attributes['aria-expanded'],'true');
    assert.equal(flatten(graph).find(n=>n.dataset.flowNode==='risk'),risk);
  }
  updateFlow('setup',null,'KRX');
  assert.equal(badge.textContent,'한국장 · 실행 구조');
  assert.match(legend.children[1].textContent,/실행 기록이 아닙니다/);
  assert.equal(shortcuts.children[4].href,'/?view=latest-decision');
  assert.equal(shortcuts.children[4].dataset.deskRoute,'latest-decision');
  activate(gate);
  assert.equal(riskPanel.hidden,true);
  assert.equal(risk.attributes['aria-expanded'],'false');
  assert.equal(gate.attributes['aria-expanded'],'true');
  assert.equal(gatePanel.hidden,false);
  assert.equal(gatePanel.children.at(-1).textContent,'운용 명령 열기');
  assert.equal(gatePanel.children.at(-1).href,'/?view=commands');
  const broker=flatten(graph).find(n=>n.attributes['aria-label']==='실주문 연결 상태');
  assert.equal(broker.children[0].textContent,'현재 실주문 미연결');
  assert.match(broker.children[1].textContent,/증권사 주문 전송 기능은 연결되지 않았습니다/);
  assert.doesNotMatch(flatten(graph).map(n=>n.textContent||'').join(' '),/사용자|직접 제출/);
  updateFlow('desktop',null,'US');
  assert.equal(graph.dataset.flowMarket,'US');
  assert.equal(details.parentElement,board);
  assert.ok(!flatten(graph).some(n=>n.id===gatePanel.id));
  assert.equal(graph.children.find(n=>n.dataset.stage==='market').children[0].textContent,'Alpaca IEX');
  updateFlow('desktop',null,'KRX');
  assert.equal(graph.dataset.flowMarket,'KRX');
  assert.equal(disconnected,1);
  assert.equal(flatten(graph).filter(n=>n.tag==='button').length,Object.keys(krxFlowNodes).length);
  function activate(button){button.events.click();}
});
