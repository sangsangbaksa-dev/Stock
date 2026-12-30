import test from 'node:test';
import assert from 'node:assert/strict';
import {krxFlowNodes,krxFlowRoutes,krxFlowLayout,krxFlowLinks,krxFlowLinkConditions,compactDirectedWires,deepReviewLanes,wirePath,updateFlow} from '../public/flow.js';
import {dailyUsage,krxSlotCaps} from '../public/krx-budget.js';
import {maxKrxDebates,maxKrxHoldings} from '../public/krx-sweep.js';
import {parseFlowImport} from '../public/flow-observation.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';

test('KRX graph keeps ordinary/urgent Claude and rules-only lanes separate from approved manual checks',()=>{
  assert.deepEqual(krxFlowRoutes.shared,['data','gate']);
  assert.deepEqual(krxFlowRoutes.automatic,[['sonnet'],['opus']]);
  assert.deepEqual(krxFlowRoutes.watch,['watch']);
  assert.deepEqual(krxFlowRoutes.rules,['rules','rulesDoc']);
  assert.deepEqual(krxFlowRoutes.reserve,['reserve']);
  assert.deepEqual(krxFlowRoutes.manual,[['triage','jury','debate'],['risk']]);
  assert.deepEqual(krxFlowRoutes.decision,[['fable'],['hold']]);
  assert.deepEqual(krxFlowRoutes.final,['validate']);
  assert.deepEqual(krxFlowRoutes.outcomes,[['saved'],['rejected']]);
  assert.deepEqual(krxFlowRoutes.optional,['report']);
  assert.deepEqual(krxFlowNodes.reserve.action,[
    'npm run kr:agent-review -- "점검파일.json"',
    'npm run kr:claim-fable -- full "점검파일.json"',
    'npm run kr:claim-fable -- urgent "점검파일.json"'
  ]);
  assert.equal(krxFlowNodes.sonnet.tag,'Sonnet');
  assert.equal(krxFlowNodes.opus.tag,'Opus');
  assert.equal(krxFlowNodes.triage.tag,'Opus · High');
  assert.equal(krxFlowNodes.jury.tag,'Opus · High');
  assert.equal(krxFlowNodes.debate.tag,'Fable · High');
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
  assert.match(krxFlowNodes.gate.detail,/이상급등·위험 경보.*당일 위험 상태를 확인하지 못한.*신규 편입·확대를 보류/);
  assert.match(krxFlowNodes.gate.detail,/기존 보유를 감시 대상에서 제외하지 않으며, 모의 축소는 별도로 검토/);
  assert.equal(krxFlowNodes.triage.summary,'검토 후보 0~'+maxKrxDebates+'종목');
  assert.match(krxFlowNodes.triage.detail,/후보가 0종목이면 토론·배심과 후속 모델 호출을 생략/);
  assert.match(krxFlowNodes.opus.detail,/토론·배심은 생략.*같은 신호를 일반 경로로 넘기지 않습니다/);
  assert.match(krxFlowNodes.risk.detail,/최대 한 종목을 독립 경로.*일반 경로로 넘기지 않습니다/);
  assert.equal(krxFlowNodes.report.label,'선택: 최종 보고');
});

test('network wires make branching, merges and conditional cross-links explicit',()=>{
  assert.deepEqual(Object.keys(krxFlowLayout).sort(),Object.keys(krxFlowNodes).sort());
  const targets=(source)=>krxFlowLinks.filter(link=>link[0]===source).map(link=>link[1]);
  const starts=(dest)=>krxFlowLinks.filter(link=>link[1]===dest).map(link=>link[0]);
  assert.deepEqual(targets('gate'),['sonnet','opus','reserve','rules']);
  assert.deepEqual(starts('watch'),['sonnet','opus']);
  for(const terminal of ['watch','rulesDoc'])assert.deepEqual(targets(terminal),[]);
  assert.deepEqual(targets('opus'),['watch','rules']);
  assert.deepEqual(targets('risk'),['fable','hold']);
  assert.deepEqual(starts('report'),['saved']);
  // 상시 배심이 토론보다 먼저이고, 토론은 최종 판단으로 가지 못한다.
  assert.deepEqual(starts('jury'),['triage']);
  assert.deepEqual(targets('jury'),['fable','debate']);
  assert.deepEqual(targets('debate'),['hold']);
  assert.match(krxFlowNodes.jury.detail,/확대는 3명 모두, 축소는 2명 이상/);
  assert.equal(krxFlowLinks.find(([from,to])=>from==='opus'&&to==='rules')[3],true);
  assert.equal(krxFlowLinks.find(([from,to])=>from==='saved'&&to==='report')[3],true);
  const pairs=new Set();
  for(const [from,to] of krxFlowLinks) {
    assert.ok(krxFlowNodes[from]&&krxFlowNodes[to]&&from!==to);
    assert.ok(!pairs.has(from+':'+to));
    pairs.add(from+':'+to);
    assert.ok(krxFlowLinkConditions[from+':'+to]?.trim().length>5);
  }
  assert.deepEqual(new Set(Object.keys(krxFlowLinkConditions)),pairs);
  assert.match(krxFlowLinkConditions['gate:rules'],/원본 점검 파일이 있을 때만/);
  assert.match(krxFlowLinkConditions['opus:rules'],/일반 경로 대신 규칙 관찰/);
  assert.match(krxFlowLinkConditions['opus:rules'],/원본 점검 범위.*검증된 미응답은 해당 요청 종목만/);
  assert.match(krxFlowLinkConditions['hold:validate'],/검토권이 있는 유지/);
  assert.match(krxFlowLinkConditions['reserve:risk'],/시작을 기록/);
});

test('portrait decision arrows enter their named receiving ports and optional paths are conditional',()=>{
  const paths={
    'jury:debate':'M 292 349 L 292 374',
    'risk:fable':'M 58 275 L 58 374',
    'hold:validate':'M 175 349 L 175 436',
  };
  for(const [link,path] of Object.entries(paths))assert.equal(wirePath(...link.split(':'),null,true),path);
  assert.match(compactDirectedWires['validate:rejected'],/^M 155 488 C .* 108 506$/);
  assert.match(compactDirectedWires['validate:saved'],/^M 195 488 C .* 258 506$/);
  assert.match(compactDirectedWires['saved:report'],/^M 258 558 .* 58 492$/);
  assert.equal(krxFlowLinks.find(([a,b])=>a==='hold'&&b==='validate')[3],true);
  assert.equal(krxFlowLinks.find(([a,b])=>a==='saved'&&b==='report')[3],true);
  assert.match(krxFlowNodes.reserve.label,/에이전트 심층/);
});

test('the automatic lane terminates with a status and calls neither observer when no packet exists',async()=>{
  const finished=new Date('2026-12-04T03:00:00.000Z');
  for(const [mode,state] of [['feed-blocked','feed-blocked'],['closed','closed'],['busy','busy'],
    ['data','no-data'],['error','check-error']]){
    const attempted=[];
    const result=await runKrxAutoCycle({checkMarket:()=>({mode}),now:()=>finished,
      runClaude:()=>{attempted.push('model');return {mode:'observe'};},
      rulesOnly:()=>{attempted.push('rules');return {mode:'observe'};}});
    assert.deepEqual(attempted,[]);
    assert.equal(result.health.state,state);
    assert.equal(result.health.source,'scheduled');
    assert.equal(result.health.modelReview,undefined);
  }
});

function mockElement(tag) {
  return {tag,children:[],attributes:{},dataset:{},events:{},parentElement:null,
    classes:new Set(),styleProps:{},
    classList:{add(...names){names.forEach(name=>this.owner.classes.add(name));}},
    style:{setProperty(name,value){this.owner.styleProps[name]=value;},removeProperty(name){delete this.owner.styleProps[name];}},
    getBoundingClientRect(){return {width:0}},
    focus(options){this.focused=options},
    scrollIntoView(options){this.scrolled=options},
    scrollTo(options){this.panned=options},
    append(...nodes){for (const node of nodes) {
      if (node.parentElement) node.parentElement.children=node.parentElement.children.filter(x=>x!==node);
      node.parentElement=this; this.children.push(node);
    }},
    replaceChildren(...nodes){for(const node of this.children)node.parentElement=null;this.children=[];this.append(...nodes)},
    setAttribute(name,value){this.attributes[name]=value},
    getAttribute(name){return this.attributes[name]??null},
    removeAttribute(name){delete this.attributes[name]},
    addEventListener(name,fn){this.events[name]=fn},
    querySelector(selector){return selector.startsWith('.')?this.children.find(n=>n.className===selector.slice(1)):null}
  };
}
function createMock(tag) {
  const node=mockElement(tag);
  node.style.owner=node;
  node.classList.owner=node;
  return node;
}
const flatten=node=>[node,...node.children.flatMap(flatten)];
const byClass=(node,cls)=>flatten(node).find(n=>n.className===cls);

test('desktop and portrait share every connection; selecting a role retains an honest import badge',t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-12-04T06:00:00.000Z'));
  const graph=createMock('map'),details=createMock('detail'),badge=createMock('badge'),legend=createMock('legend');
  legend.className='flow-legend';
  const board=createMock('board');
  board.append(graph,legend,details);
  const ids={'flow-map':graph,'flow-details':details,'flow-state':badge};
  const before=globalThis.document, priorObserver=globalThis.ResizeObserver;
  let disconnected=0, resized, mastHeight=70;
  const mast={getBoundingClientRect:()=>({height:mastHeight})};
  globalThis.document={createElement:createMock,createElementNS:(_ns,tag)=>createMock(tag),getElementById:id=>ids[id],
    querySelector:selector=>selector==='.desk-mast'?mast:null};
  globalThis.ResizeObserver=class {
    constructor(fn){resized=fn;} observe(){} disconnect(){disconnected++;}
  };
  t.after(()=>{
    if(before)globalThis.document=before;else delete globalThis.document;
    if(priorObserver)globalThis.ResizeObserver=priorObserver;else delete globalThis.ResizeObserver;
  });
  updateFlow('setup',null,'KRX');
  assert.equal(graph.dataset.flowMarket,'KRX');
  assert.equal(badge.textContent,'한국장 · 실행 구조');
  assert.equal(details.hidden,false);
  const rendered=flatten(graph);
  const nodes=rendered.filter(n=>n.dataset.flowNode);
  const assertNames=(visibleClass)=>{
    for(const node of nodes){
      const caption=byClass(node,visibleClass).textContent;
      assert.ok(node.attributes['aria-label'].startsWith(caption),node.dataset.flowNode+': '+caption);
    }
  };
  assertNames('krx-network-node-title');
  const svg=rendered.find(n=>n.tag==='svg');
  const wires=svg.children.filter(n=>n.classes.has('krx-network-wire'));
  const assertVisibleWires=(compact)=>{
    const [,,width,height]=svg.attributes.viewBox.split(' ').map(Number);
    for(const wire of wires){
      const from=wire.attributes['data-from'],to=wire.attributes['data-to'];
      const obstacles=nodes.filter(n=>![from,to].includes(n.dataset.flowNode));
      let previous=null;
      for(const [match,op,raw] of wire.attributes.d.matchAll(/([MLCQ])([^MLCQ]*)/g)){
        const args=raw.trim().split(/[, ]+/).map(Number);
        if(op==='M'){previous=args;continue;}
        const samples=op==='L'?2:op==='Q'?4:6;
        assert.equal(args.length,samples,match);
        assert.equal(previous?.length,2,match);
        const end=args.slice(-2);
        for(let i=0;i<=100;i++){
          const t=i/100,v=1-t;
          const [x,y]=[0,1].map(k=>op==='L'?v*previous[k]+t*end[k]:
            op==='Q'?v*v*previous[k]+2*v*t*args[k]+t*t*end[k]:
              v**3*previous[k]+3*v*v*t*args[k]+3*v*t*t*args[k+2]+t**3*end[k]);
          assert.ok(x>=2&&x<=width-2&&y>=2&&y<=height-2,from+' → '+to+' leaves the canvas');
          for(const node of obstacles){
            const style=node.styleProps;
            assert.ok(Math.abs(x-parseFloat(style['--node-x']))>=parseFloat(style['--node-width'])/2+1||
              Math.abs(y-parseFloat(style['--node-y']))>=(compact?23:29)+1,
              from+' → '+to+' passes behind '+node.dataset.flowNode+' ('+(compact?'portrait':'desktop')+')');
          }
        }
        previous=end;
      }
    }
  };
  assertVisibleWires(false);
  const dashed=wires.filter(n=>n.classes.has('krx-network-conditional'));
  assert.ok(dashed.length>0&&dashed.length<wires.length);
  assert.equal(nodes.length,Object.keys(krxFlowNodes).length);
  assert.equal(wires.length,krxFlowLinks.length);
  assert.deepEqual(wires.map(n=>[n.attributes['data-from'],n.attributes['data-to']]),krxFlowLinks.map(item=>item.slice(0,2)));
  assert.equal(nodes.filter(n=>n.attributes['aria-pressed']==='true').length,1);
  assert.ok(nodes.every(n=>n.attributes['aria-controls']==='flow-details'));
  for(const key of ['common','auto','rules','manual']) assert.equal(nodes.filter(n=>n.id==='krx-flow-'+key).length,1);
  const risk=nodes.find(n=>n.dataset.flowNode==='risk'),gate=nodes.find(n=>n.dataset.flowNode==='gate');
  assert.equal(gate.attributes['aria-pressed'],'true');
  assert.equal(byClass(details,'krx-network-detail-title').textContent,krxFlowNodes.gate.label);
  assert.equal(byClass(details,'krx-network-detail-link').href,'/?view=commands');
  assert.equal(byClass(details,'krx-network-neighbors').attributes['aria-label'],'연결 조건 · 실행 기록 아님');
  assert.deepEqual(flatten(details).filter(n=>n.className==='krx-network-relation-condition').map(n=>n.textContent),
    ['data:gate','gate:sonnet','gate:opus','gate:reserve','gate:rules'].map(pair=>krxFlowLinkConditions[pair]));
  const shortcuts=byClass(graph,'krx-network-jumps').children;
  assert.equal(shortcuts[0].attributes['aria-current'],'true');
  shortcuts[2].events.click();
  assert.equal(shortcuts[0].attributes['aria-current'],undefined);
  assert.equal(shortcuts[2].attributes['aria-current'],'true');
  assert.equal(byClass(graph,'krx-network-selected-title').textContent,krxFlowNodes.opus.label);
  const action=byClass(graph,'krx-network-pane-button');
  action.events.click();
  const heading=byClass(details,'krx-network-detail-title');
  assert.equal(heading.focused.preventScroll,true);
  assert.equal(heading.scrolled.block,'start');
  const roles=flatten(details).filter(n=>n.className==='krx-network-detail-link');
  roles.find(n=>n.textContent===krxFlowNodes.rules.label).events.click();
  assert.equal(heading.textContent,krxFlowNodes.rules.label);
  assert.equal(shortcuts[3].attributes['aria-current'],'true');
  byClass(details,'krx-network-pane-button').events.click();
  assert.equal(nodes.find(n=>n.dataset.flowNode==='rules').scrolled.block,'nearest');
  risk.events.click();
  assert.equal(risk.attributes['aria-pressed'],'true');
  assert.equal(gate.attributes['aria-pressed'],'false');
  assert.match(flatten(details).find(n=>n.tag==='p').textContent,/토론·배심은 생략/);
  assert.deepEqual(wires.filter(n=>n.dataset.connected==='true').map(n=>n.attributes['data-from']+':'+n.attributes['data-to']),
    ['reserve:risk','risk:fable','risk:hold']);

  assert.equal(svg.attributes.viewBox,'0 0 1160 664');
  const intro=byClass(graph,'krx-network-steps').children.map(node=>node.textContent).join(' ');
  assert.match(intro,/30분 예약은 관찰 파일에서 끝납니다.*심층 검토는 에이전트가 진행/);
  assert.match(intro,/원본 점검 파일이 없으면.*점검 상태만/);
  assert.match(intro,/기록을 불러와도 점검·모델·주문을 실행하지 않습니다/);
  const paper=byClass(graph,'krx-network-paper');
  assert.ok(graph.children.indexOf(paper)>graph.children.indexOf(byClass(graph,'krx-network-viewport')));
  assert.match(paper.children[0].textContent,/별도.*모의 5거래일 검증/);
  assert.match(paper.children[1].textContent,/에이전트 결과 검산에서 이어지지 않습니다/);
  assert.equal(paper.children[2].href,'/?view=ops');
  assert.equal(paper.children[2].dataset.deskRoute,'ops');
  const research=byClass(graph,'krx-network-paper krx-network-research');
  assert.match(research.children[0].textContent,/연구 가설.*모의 비교/);
  assert.match(research.children[1].textContent,/에이전트 표결·비중 변경·주문으로 전달되지 않습니다/);
  assert.equal(research.children[2].href,'./research.html');
  const viewport=byClass(graph,'krx-network-viewport');
  const left=wires[0].attributes.d;
  const view=byClass(graph,'krx-network-view');
  assert.equal(view.hidden,true);
  assert.equal(view.children[1].disabled,true);
  assert.equal(board.styleProps['--network-scroll-clearance'],'82px');
  viewport.clientWidth=720;
  resized();
  assert.equal(view.hidden,false);
  assert.equal(view.children[1].disabled,false);
  assert.equal(byClass(graph,'krx-network-canvas').styleProps['--map-scale'],'1.2');
  assert.equal(svg.attributes.viewBox,'0 0 350 580');
  viewport.clientWidth=290;
  mastHeight=178;
  resized();
  assert.equal(board.styleProps['--network-scroll-clearance'],'190px');
  assert.equal(svg.attributes.viewBox,'0 0 350 580');
  assert.notEqual(wires[0].attributes.d,left);
  assert.equal(byClass(graph,'krx-network-canvas').dataset.compact,'true');
  assertNames('krx-network-node-brief');
  assertVisibleWires(true);
  assert.equal(risk.attributes['aria-label'],'긴급 위험 · '+krxFlowNodes.risk.label);
  const zoom=byClass(graph,'krx-network-view').children;
  const canvas=byClass(graph,'krx-network-canvas');
  const fitScale=Number(canvas.styleProps['--map-scale']);
  const portraitWire=wires[0].attributes.d;
  viewport.clientHeight=300;
  zoom[1].events.click();
  assert.equal(viewport.dataset.mode,'actual');
  assert.equal(zoom[1].attributes['aria-pressed'],'true');
  assert.equal(svg.attributes.viewBox,'0 0 350 580');
  assert.equal(wires[0].attributes.d,portraitWire);
  assert.equal(canvas.dataset.compact,'true');
  assert.equal(Number(canvas.styleProps['--map-scale']),fitScale*1.55);
  assert.ok(viewport.panned.top>0);
  assert.equal(risk.attributes['aria-pressed'],'true');
  zoom[0].events.click();
  assert.equal(viewport.dataset.mode,'fit');
  assert.equal(svg.attributes.viewBox,'0 0 350 580');
  assert.equal(Number(canvas.styleProps['--map-scale']),fitScale);
  // A different dashboard snapshot cannot imply an imported graph record.
  const at='2026-12-04T00:30:00.000Z';
  updateFlow('desktop',{},'KRX',{state:'complete',observationOnly:true,ruleBased:true});
  assert.equal(badge.textContent,'한국장 · 실행 구조');
  assert.equal(badge.dataset.evidenceFreshness,'none');
  const fixture={version:1,market:'KRX',state:'complete',checkedAt:at,rows:[{symbol:'005930',route:'skip',quoteAt:at}]};
  const rulesFixture={...fixture,observationOnly:true,engine:'local-rules',
    ruleReport:{mode:'observe',generatedAt:at,counts:{fresh:1}}};
  const watchFixture={...fixture,observationOnly:true,modelReview:{requested:1,responded:1},
    rows:[{...fixture.rows[0],reason:'관찰 근거',invalidate:'조건',
      arguments:[{side:'자동 관찰의 반대 근거',note:'반대'}]}]};
  for (const [body,label,nodesWithRecords] of [
    [rulesFixture,'규칙 관찰',['data','rulesDoc']],
    [watchFixture,'자동 관찰',['data','watch']],
    [fixture,'가져온 분석 결과',['data']],
    [{...rulesFixture,state:'error',rows:[{...fixture.rows[0],quoteAt:null}],ruleReport:{...rulesFixture.ruleReport,mode:'stale',counts:{fresh:0}}},'점검 실패',['rulesDoc']],
  ]) {
    const {record}=parseFlowImport(body);
    updateFlow('desktop',{},'KRX',{records:[record]});
    assert.equal(badge.textContent,'오늘 파일 · '+label);
    assert.equal(badge.dataset.evidenceFreshness,'today');
    assert.match(badge.title,/선택 종목 005930/);
    assert.deepEqual(nodes.filter(node=>node.dataset.recorded==='true').map(node=>node.dataset.flowNode),nodesWithRecords);
    assert.equal(risk.attributes['aria-pressed'],'true');
    assert.equal(flatten(graph).find(n=>n.dataset.flowNode==='risk'),risk);
  }
  const baseRow={symbol:'005930',route:'debate',quoteAt:at};
  const artifact={version:1,market:'KRX',state:'complete',checkedAt:at,rows:[baseRow,{symbol:'000660',route:'skip'}]};
  const plain=parseFlowImport(artifact).record;
  const ledger=parseFlowImport({recordedAt:at,result:artifact}).record;
  updateFlow('desktop',{},'KRX',{state:'complete',records:[ledger,plain]});
  assert.equal(nodes.find(n=>n.dataset.flowNode==='saved').dataset.recorded,'true');
  assert.equal(nodes.find(n=>n.dataset.flowNode==='data').dataset.recorded,'true');
  assert.equal(nodes.find(n=>n.dataset.flowNode==='fable').dataset.recorded,'false');
  assert.equal(nodes.find(n=>n.dataset.flowNode==='jury').dataset.recorded,'false');
  const [recordSelect,symbolSelect]=flatten(byClass(graph,'krx-records')).filter(n=>n.tag==='select');
  symbolSelect.value='000660';
  symbolSelect.events.change();
  assert.equal(nodes.find(n=>n.dataset.flowNode==='data').dataset.recorded,'false');
  recordSelect.value='1';
  recordSelect.events.change();
  assert.equal(nodes.find(n=>n.dataset.flowNode==='data').dataset.recorded,'true');
  assert.equal(nodes.find(n=>n.dataset.flowNode==='saved').dataset.recorded,'false');
  const importedData=nodes.find(n=>n.dataset.flowNode==='data');
  assertNames('krx-network-node-brief');
  assert.equal(importedData.attributes['aria-label'],'시장 점검 · '+krxFlowNodes.data.label+' · 가져온 파일에 기록 있음');
  viewport.clientWidth=1160;
  resized();
  assertNames('krx-network-node-title');
  assert.equal(importedData.attributes['aria-label'],krxFlowNodes.data.label+' · 가져온 파일에 기록 있음');
  updateFlow('setup',null,'KRX');
  assert.equal(importedData.attributes['aria-label'],krxFlowNodes.data.label);
  assert.equal(badge.textContent,'한국장 · 실행 구조');
  assert.match(legend.children[2].textContent,/화살표 끝이 다음 단계/);
  const importLink=byClass(graph,'krx-network-import');
  assert.equal(importLink.textContent,'기록 불러오기');
  assert.equal(importLink.events.click,undefined);
  assert.equal(importLink.href,'/?view=latest-decision');
  assert.equal(importLink.dataset.deskRoute,'latest-decision');
  const broker=byClass(graph,'krx-network-broker');
  assert.equal(broker.children[0].textContent,'현재 실주문 미연결');
  assert.match(broker.children[1].textContent,/증권사로 주문을 전송하지 않습니다/);
  assert.match(broker.children[2].textContent,/잔고 조회.*직접 요청.*읽기 전용/);
  assert.doesNotMatch(flatten(graph).map(n=>n.textContent||'').join(' '),/사용자|직접 제출/);
  updateFlow('desktop',null,'US');
  assert.equal(graph.dataset.flowMarket,'US');
  assert.equal(details.parentElement,board);
  assert.equal(board.styleProps['--network-scroll-clearance'],undefined);
  assert.ok(!flatten(graph).some(n=>n===svg));
  assert.equal(graph.children.find(n=>n.dataset.stage==='market').children[0].textContent,'Alpaca IEX');
  updateFlow('desktop',null,'KRX');
  assert.equal(graph.dataset.flowMarket,'KRX');
  assert.equal(disconnected,2);
  assert.equal(flatten(graph).filter(n=>n.dataset.flowNode).length,Object.keys(krxFlowNodes).length);
});


test('text route guide only exposes true direction ordered in the graph',()=>{
  for(const lane of deepReviewLanes){
    assert.equal(lane.nodes[0],'reserve');
    assert.equal(lane.nodes.at(-1),'saved');
    for(let i=1;i<lane.nodes.length;i++)
      assert.ok(krxFlowLinks.some(([from,to])=>from===lane.nodes[i-1]&&to===lane.nodes[i]));
  }
  const urgent=deepReviewLanes.find(lane=>lane.role==='urgent');
  assert.ok(urgent.nodes.includes('risk'));
  assert.ok(!urgent.nodes.some(node=>['triage','debate','jury'].includes(node)));
});
