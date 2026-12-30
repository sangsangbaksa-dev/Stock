import {mountLegacyFlow} from './flow-legacy.js';
import {createFlowRecordsPanel} from './flow-records-panel.js';
import {dailyUsage,krxSlotCaps} from './krx-budget.js';
import {maxKrxDebates,maxKrxHoldings} from './krx-sweep.js';

const item = (label, tag, summary, detail, action=null) => ({label,tag,summary,detail,action});
const slotLimit='30분 구간 상한 일반 '+krxSlotCaps.full+'회 / 긴급 '+krxSlotCaps.urgent+'회';
const dailyLimit='거래일 사용량은 주간 한도의 '+(dailyUsage.cap/100)+'% 보호 한도를 우선 적용합니다.';
export const krxFlowNodes = {
  data:item('공개 시장 데이터 점검','로컬 터미널','시세원 이용 조건 · 완료 시세 · 관련 뉴스',
    '시세·뉴스 자동 이용 조건을 확인한 경로만 새로 조회합니다. 한국 주식 전체를 대상으로 연결된 국내 상장주 목록을 불러옵니다. 장외·비상장 주식은 검증된 시세가 없어 자동 분석에서 보류합니다. 신규 후보를 검토하기 전에 기존 보유나 모의 바스켓의 전 종목을 먼저 확인합니다. 완료 시세와 필수 일봉, 출처를 확인하며 오래되거나 상충하는 자료는 검토 근거로 쓰지 않습니다.','npm run kr:check'),
  gate:item('보유 전체 검증 후 검토','로컬 제한','보유 전체 · 운용 명령 · 비용·한도',
    '기존 보유 전체(최대 '+maxKrxHoldings+'종목), 또는 설정된 보유가 없으면 모의 바스켓 전 종목을 검증합니다. 일부 보유가 누락되거나 최신 완료 시세·필수 일봉·필요한 보유 비중을 확인할 수 없으면 모델을 호출하지 않습니다. 이상급등·위험 경보가 있거나 당일 위험 상태를 확인하지 못한 종목은 신규 편입·확대를 보류합니다. 그 이유만으로 기존 보유를 감시 대상에서 제외하지 않으며, 모의 축소는 별도로 검토합니다. 검증 후에도 운용 명령, 거래비용과 Claude 사용량 기준을 충족해야 합니다. '+dailyLimit),
  sonnet:item('일반 자동 관찰','Sonnet','짧은 관찰 메모',
    '일반 검토 조건과 예약 한도를 충족한 종목만 전달합니다. 긴급으로 분류됐거나 확인이 보류된 긴급 신호는 일반 경로에서 제외합니다. 사용량이 빠듯하면 한 종목만 확인합니다. '+slotLimit+'를 적용하며, 실제 부여 횟수는 사용량과 자료에 따라 더 적을 수 있습니다.'),
  opus:item('긴급 자동 관찰','Opus','독립 위험 확인 · 토론·배심 없음',
    '확인된 긴급 신호 중 검토권을 확보한 최대 한 종목만 독립적으로 위험을 확인합니다. 토론·배심은 생략하고, 긴급 검토가 막혀도 같은 신호를 일반 경로로 넘기지 않습니다. '+slotLimit+'를 적용하되, 예약 자동 실행은 일반과 긴급을 합쳐 구간당 최대 한 번입니다.'),
  watch:item('Claude 관찰 기록','읽기 전용','관찰 메모만 저장',
    '자동 결과에는 근거, 반대 가능성과 무효화 조건을 담습니다. 목표 비중도, 독립 배심 표도, 주문도 만들지 않습니다.','.watch.json'),
  rules:item('로컬 규칙 관찰','모델 미사용','자료 누락 · 급변 · 집중 점검',
    '보유 점검이 불완전하거나 구독 여유가 없거나 모델이 실패하면 최신 시세 여부, 급변 신호, 보유 비중과 업종 집중을 로컬에서 확인합니다. Claude 프롬프트 전 인증 점검의 일시 연결 오류만 같은 거래일의 다음 적격 30분 슬롯에서 1회 재시도합니다. 이미 호출했거나 호출 여부가 불확실하면 같은 요청을 재발송하지 않습니다. 추가 결제나 API, 다른 계정으로 전환하지 않습니다.','npm run kr:fallback -- 점검파일.json'),
  rulesDoc:item('규칙 관찰 기록','읽기 전용','비중 변경 없이 기록',
    '원본 점검 파일이 있을 때만 규칙 관찰을 저장합니다. 휴장·시세원 권한 미확인·시세 오류 등으로 점검 파일이 없으면 모델·규칙 관찰 대신 상태만 남깁니다. 수동 규칙 재검토에서 과거 시세를 현재 시세로 바꾸지 않습니다. 모의 비중 변경이나 배심을 만들지 않습니다.','.rules.json'),
  reserve:item('에이전트 심층 검토권','Sonnet · Low','종목·비용·예산 확인',
    '별도로 시작된 심층 검토는 에이전트 총괄이 맡습니다. 보유 전체를 검증하고 크기·시세·예산을 대조한 뒤 권한이 있는 종목만 맡깁니다. 검토권이 없으면 여기서 종료합니다. 긴급 검토권이 없으면 해당 신호를 일반 검토로 넘기지 않습니다. 심층 검토권은 에이전트가 하나씩 순차로 확보하며, 직전 검토 종료 뒤 실제 /usage를 갱신해야 다음 검토권을 확인할 수 있습니다. 같은 검토를 중복 실행하거나 지난 구간을 소급 실행하지 않습니다. '+slotLimit+'는 부여 상한이며 실제 부여 수는 더 적을 수 있습니다. '+dailyLimit,['npm run kr:agent-review -- "점검파일.json"','npm run kr:claim-fable -- full "점검파일.json"','npm run kr:claim-fable -- urgent "점검파일.json"']),
  triage:item('일반 후보 선별','Opus · High','검토 후보 0~'+maxKrxDebates+'종목',
    '보유 전체를 본 뒤, 같은 회차의 가격과 해당 종목 공식 공시가 모두 동결된 검토권 후보 중에서 유지 판단을 바꿀 만한 후보만 최대 '+maxKrxDebates+'종목까지 선별합니다. 후보가 0종목이면 토론·배심과 후속 모델 호출을 생략합니다. 가격·공시가 모두 있는 후보가 없으면 일반 변경 검토권부터 요청하지 않습니다. 가격·공시 ID가 있다는 것과 내용이 주장을 뒷받침한다는 것은 별개입니다. 검토권의 종목별 범위에서 관찰 전용, 축소 검토, 확대 검토 가능을 구분합니다. 확대 검토 가능은 승인과 다릅니다.','debate-triage'),
  debate:item('의견 갈릴 때 토론','Fable · High','표는 바꾸지 않고 쟁점만 정리',
    '상시 배심의 의견이 갈렸을 때만 부릅니다. Fable High 찬성·반대 에이전트가 같은 원자료를 별도 세션에서 읽고 변경 근거와 유지 쪽의 가장 강한 반론을 대조합니다. 두 판단을 가를 관측과 무효화 조건을 남깁니다. 한 기사나 공시를 여러 곳에서 인용해도 원출처는 하나입니다.'),
  jury:item('상시 독립 배심 3명','Opus · High','증거 · 위험 · 반론',
    '후보가 남은 회차마다 Opus High 증거·위험·반론 배심 3명이 토론보다 먼저, 서로의 의견을 보지 않고 판단합니다. 실제 별도 세션에서 확보한 역할별 표만 사용합니다. 모의 확대는 3명 모두, 축소는 2명 이상이 같은 방향이어야 하고 비용 기준도 넘어야 합니다. 갈리면 확대하지 않습니다.'),
  risk:item('긴급 독립 위험 검토','Fable · High','토론·배심 대신 위험 확인',
    '확인된 긴급 신호 중 최대 한 종목을 독립 경로에서 검토합니다. 토론·배심은 생략하지만 반대 근거, 최신 시세와 거래비용은 확인합니다. 승인한 목표 비중을 기록하고 변경안과 대조합니다. 검토가 막혀도 일반 경로로 넘기지 않습니다. 긴급 검토 에이전트는 예약과 실제 시작을 구분하고 호출 직전 started를 확인합니다. 시작하지 않은 예약은 만료 뒤 신호가 아직 유효하고 기준을 충족할 때만 재배정합니다.','npm run kr:start -- 검토권ID 점검파일.json'),
  fable:item('모의 최종 판단','Fable','유지 또는 모의 비중안',
    '후보 선별·배심은 Opus High, 찬반 토론·긴급 심층 검토는 Fable High입니다. 각 역할 전에 사용량 여유를 확인합니다. 비중을 변경할 근거가 남았을 때만 최종 판단을 맡깁니다. 검토권, 비용, 신선도나 필요한 의견이 부족하면 기존 비중을 유지합니다. 실주문을 만들지 않습니다.'),
  validate:item('에이전트 결과 검산','로컬 검증','검토권 · 시세 · 비용 · 비중',
    '변경안과 유지 결과 모두 원본 점검과 검토권을 대조합니다. 비중을 바꿀 때는 당시 시세, 근거와 비용, 종목·업종 및 현금 한도를 추가로 확인합니다.','npm run kr:validate -- 결과.json 점검파일.json'),
  hold:item('비중 유지','추가 호출 없음','변경 근거가 부족하면 종료',
    '후보가 없거나 독립 의견·비용 기준을 충족하지 못하면 기존 비중을 유지합니다. 검토권이 있는 유지 결과도 원장에 남기려면 검산을 거칩니다.'),
  saved:item('모의 판정 기록','검산 통과','유지 또는 승인된 비중 변경',
    '에이전트가 제출하고 로컬 검산을 통과한 모의 판정만 회차별 원장에 저장합니다. 같은 결과를 다시 검산하면 기존 기록을 확인할 수 있습니다.'),
  rejected:item('기존 원장 보존','검산 실패','새 판정 기록 없음',
    '자료가 오래됐거나 승인 비중이 다르거나 검토권이 없으면 원장을 갱신하지 않습니다. 자동·규칙 관찰은 각 관찰 파일에 남습니다.'),
  report:item('선택: 최종 보고','Opus','요청 시 검산한 근거 요약',
    '이 노드는 검산 뒤 Opus 보고만 표시합니다. 네 Fable 연구 역할은 운영자 요청과 사용량 확인이 필요한 별도 경로이며 에이전트 명단에서 확인합니다. 사전 시나리오·뉴스는 기준시각까지의 자료, 성공·실패 요인과 전략은 검산된 모의 기록만 사용합니다. 비중·원장을 수정하거나 주문하지 않습니다.','closing-reporter')
};

export const krxFlowRoutes = {
  shared:['data','gate'],
  automatic:[['sonnet'],['opus']],
  watch:['watch'],
  rules:['rules','rulesDoc'],
  reserve:['reserve'],
  manual:[['triage','jury','debate'],['risk']],
  decision:[['fable'],['hold']],
  final:['validate'],
  outcomes:[['saved'],['rejected']],
  optional:['report']
};

function el(tag, content, css) {
  const result = document.createElement(tag);
  if (content) result.textContent = content;
  if (css) result.className = css;
  return result;
}

// Canvas coordinates represent relationships, not execution timing. The same world is
// used for fit and 1:1 views, so a zoom never changes the network or tab order.
const world={width:1160,height:664};
const portrait={width:350,height:580};
const previousAnchors={gate:'common',sonnet:'auto',rules:'rules',reserve:'manual'};
const paint={
  common:'#6ee7c8', ordinary:'#7cc4ff', urgent:'#ffb547', rules:'#9fb0c8', manual:'#a48bff',
};
export const krxFlowLayout={
  data:[536,74,'common'], gate:[536,258,'common'],
  sonnet:[113,237,'ordinary'], opus:[285,153,'urgent'], watch:[112,88,'ordinary'],
  rules:[286,411,'rules'], rulesDoc:[119,522,'rules'],
  reserve:[772,259,'manual'], triage:[994,161,'ordinary'], jury:[1034,305,'ordinary'],
  debate:[1044,425,'ordinary'], risk:[766,111,'urgent'],
  fable:[825,424,'manual'], hold:[561,426,'manual'], validate:[771,547,'manual'],
  saved:[962,595,'manual'], rejected:[587,595,'manual'], report:[1024,63,'manual'],
};
// An explicit cross-link is conditional, not a way to reroute an urgent signal to standard review.
export const krxFlowLinks=[
  ['data','gate','common'],
  ['gate','sonnet','ordinary'], ['gate','opus','urgent'], ['gate','reserve','manual'],
  ['gate','rules','rules',true], ['sonnet','watch','ordinary'], ['opus','watch','urgent'],
  ['sonnet','rules','rules',true], ['opus','rules','rules',true,[371,303,373,346]],
  ['rules','rulesDoc','rules'],
  ['reserve','triage','ordinary'], ['reserve','risk','urgent'],
  ['triage','jury','ordinary'], ['jury','fable','ordinary'], ['jury','debate','ordinary',true],
  ['risk','fable','urgent',false,[662,179,687,393]],
  ['triage','hold','manual',true,[900,373,650,365]],
  ['debate','hold','manual',true,[882,509,710,493]],
  ['risk','hold','manual',true,[650,168,662,393]],
  ['fable','validate','manual'], ['hold','validate','manual',true],
  ['validate','saved','manual'], ['validate','rejected','manual'],
  ['saved','report','manual',true,[1230,495,1109,104]],
];
export const deepReviewLanes=Object.freeze([
  Object.freeze({name:'일반 심층',role:'ordinary',nodes:Object.freeze(['reserve','triage','jury','fable','validate','saved'])}),
  Object.freeze({name:'긴급 심층',role:'urgent',nodes:Object.freeze(['reserve','risk','fable','validate','saved'])}),
]);
// These describe when a connection is available, not what occurred in an imported round.
export const krxFlowLinkConditions={
  'data:gate':'시세와 근거를 보유 전체 기준으로 대조',
  'gate:sonnet':'일반 검토가 허용되고 예약 한도에 여유가 있을 때',
  'gate:opus':'확인된 긴급 신호가 자동 검토권을 받을 때',
  'gate:reserve':'에이전트 심층 경로가 시작되고 비용·명령·한도를 충족할 때',
  'gate:rules':'원본 점검 파일이 있을 때만: 보유 자료가 빠졌거나 모델 검토가 허용되지 않은 경우',
  'sonnet:watch':'일반 검토에서 검증 가능한 관찰이 반환될 때',
  'opus:watch':'긴급 검토에서 검증 가능한 관찰이 반환될 때',
  'sonnet:rules':'모델 실행 실패 시 원본 점검 범위로 규칙 대체 가능. 검증된 미응답은 해당 요청 종목만',
  'opus:rules':'일반 경로 대신 규칙 관찰. 모델 실행 실패 시 원본 점검 범위, 검증된 미응답은 해당 요청 종목만',
  'rules:rulesDoc':'원본 점검 파일이 있을 때만 저장',
  'reserve:triage':'일반 검토권을 받은 뒤',
  'reserve:risk':'긴급 검토권을 받고 실제 시작을 기록한 뒤',
  'triage:jury':'선별 후보가 한 종목 이상일 때 상시 배심 3명에게 같은 자료를 따로 전달',
  'jury:fable':'확대는 3명 전원, 축소는 2명 이상이 같은 방향이고 비용 조건을 갖췄을 때',
  'jury:debate':'의견이 갈렸을 때만. 이미 나온 표는 바꾸지 않음',
  'risk:fable':'독립 위험 검토를 거쳐 변경 근거가 남을 때',
  'triage:hold':'선별된 토론 후보가 없을 때',
  'debate:hold':'갈린 이유와 다음에 확인할 관측만 남기고 유지',
  'risk:hold':'긴급 검토에서 비중 변경이 승인되지 않을 때',
  'fable:validate':'모의 비중안 또는 유지 결과를 원본과 대조',
  'hold:validate':'검토권이 있는 유지 결과를 기록하려는 경우만',
  'validate:saved':'검산을 통과한 결과만 기록',
  'validate:rejected':'검산 실패 시 기존 원장을 그대로 유지',
  'saved:report':'검산 결과에 대한 보고를 별도로 요청할 때',
};
const portraitPositions={
  data:[175,36], gate:[175,175], sonnet:[292,104], opus:[292,175], watch:[292,36],
  rules:[58,104], rulesDoc:[58,36], reserve:[175,252], triage:[292,252],
  jury:[292,326], debate:[292,403], risk:[58,252], fable:[58,403],
  hold:[175,326], validate:[175,465], saved:[258,535], rejected:[108,535], report:[58,465],
};
const portraitTitles={
  data:'시장 점검', gate:'보유 전체 검증', sonnet:'일반 자동', opus:'긴급 자동', watch:'Claude 기록',
  rules:'규칙 관찰', rulesDoc:'규칙 기록', reserve:'심층 검토권', triage:'일반 선별', debate:'갈릴 때 토론',
  jury:'상시 배심 3명', risk:'긴급 위험', fable:'모의 최종 판단', hold:'비중 유지', validate:'결과 검산',
  saved:'모의 기록', rejected:'원장 보존', report:'선택 보고',
};
// Guide fallback and reporting curves through gaps rather than behind unrelated roles.
const portraitCurves={
  'gate:sonnet':[211,124,224,121],
  'sonnet:rules':[250,74,100,74],
  'opus:watch':[347,146,346,63],
  'opus:rules':[188,109,124,135],
  'risk:hold':[70,304,111,332],
  'triage:hold':[206,277,232,293],
};

// Explicit source and receiving ports prevent rounded curves from making
// a cross-map arrow appear to exit the receiving node on small displays.
export const compactDirectedWires=Object.freeze({
  'reserve:triage':'M 221 252 L 240 252',
  'reserve:risk':'M 129 252 L 110 252',
  'triage:jury':'M 292 275 L 292 297',
  'jury:debate':'M 292 349 L 292 374',
  'jury:fable':'M 262 349 L 262 362 Q 262 370 254 370 L 90 370 Q 82 370 82 374',
  'debate:hold':'M 246 403 L 196 403 Q 188 403 188 395 L 188 355',
  'risk:fable':'M 58 275 L 58 374',
  'fable:validate':'M 104 414 L 112 414 Q 119 414 119 422 L 119 455 Q 119 465 123 465',
  'hold:validate':'M 175 349 L 175 436',
  'validate:rejected':'M 155 488 C 155 500 108 490 108 506',
  'validate:saved':'M 195 488 C 195 500 258 490 258 506',
  'saved:report':'M 258 558 L 258 566 Q 258 570 252 570 L 38 570 Q 32 570 32 563 L 32 504 Q 32 496 45 496 L 49 496 Q 58 496 58 492',
});
const nodeRadius=(key,compact)=>compact?(key==='gate'?57:46):(key==='gate'?101:78);

function anchor(key,toward,positions,compact,extra=0) {
  const [x,y]=positions[key], dx=toward[0]-x, dy=toward[1]-y;
  const halfHeight=compact?23:29;
  const t=1/Math.max(Math.abs(dx)/(nodeRadius(key,compact)+extra),Math.abs(dy)/(halfHeight+extra));
  return [x+dx*t,y+dy*t];
}

export function wirePath(from,to,curve,compact) {
  if(compact&&Object.hasOwn(compactDirectedWires,from+':'+to))return compactDirectedWires[from+':'+to];
  const positions=compact?portraitPositions:krxFlowLayout;
  const [x,y]=positions[from], [u,v]=positions[to], pad=compact?5:9;
  const endOf=(key,toward,extra=0)=>anchor(key,toward,positions,compact,extra);
  if (curve) {
    const [cx,cy,dx,dy]=curve;
    return 'M '+endOf(from,[cx,cy]).join(' ')+' C '+curve.join(' ')+' '+endOf(to,[dx,dy],pad).join(' ');
  }
  const [x1,y1]=endOf(from,[u,v]), [x2,y2]=endOf(to,[x,y],pad);
  if (Math.abs(x2-x1)>Math.abs(y2-y1)) {
    const mid=(x1+x2)/2;
    return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
  }
  const mid=(y1+y2)/2;
  return `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`;
}

function vector(tag,attrs={}) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  Object.entries(attrs).forEach(([key,value])=>node.setAttribute(key,String(value)));
  return node;
}

function mountKrxFlow(graph, details, legend, badge) {
  const controls=new Map(), jumpButtons=new Map();
  const mast=document.querySelector?.('.desk-mast');
  let active=null, actual=false, compact=null, scale=1;
  function paintNodeName(key,button) {
    const full=krxFlowNodes[key].label, visible=compact?portraitTitles[key]:full;
    // Mobile speech input needs the on-screen caption at the start of the name.
    const name=full.startsWith(visible)?full:visible+' · '+full;
    button.setAttribute('aria-label',name+(button.dataset.recorded==='true'?' · 가져온 파일에 기록 있음':''));
  }
  const scene=el('div',null,'krx-network-scene');
  const viewport=el('div',null,'krx-network-viewport');
  viewport.id='krx-network-viewport';
  viewport.tabIndex=0;
  viewport.setAttribute('role','region');
  viewport.setAttribute('aria-label','에이전트 마인드맵');
  viewport.setAttribute('aria-describedby','krx-network-hint');
  viewport.append(scene);
  const canvas=el('div',null,'krx-network-canvas');
  scene.append(canvas);
  const svg=vector('svg',{viewBox:`0 0 ${world.width} ${world.height}`,'aria-hidden':'true'});
  svg.classList.add('krx-network-wires');
  const defs=vector('defs');
  for(const [role,color] of Object.entries(paint)) {
    const marker=vector('marker',{id:'krx-wire-'+role,viewBox:'0 0 9 8',refX:9,refY:4,markerWidth:8,markerHeight:8,markerUnits:'userSpaceOnUse',orient:'auto'});
    marker.append(vector('path',{d:'M 0 0 L 9 4 L 0 8 Z',fill:color}));
    defs.append(marker);
  }
  svg.append(defs);
  const wires=krxFlowLinks.map(([from,to,role,conditional,curve])=>{
    const edge=vector('path',{stroke:paint[role],'marker-end':'url(#krx-wire-'+role+')',
      'data-from':from,'data-to':to});
    edge.classList.add('krx-network-wire');
    if(['fable','hold','validate','saved','rejected','report'].includes(to))edge.classList.add('krx-network-decision-wire');
    if(conditional) edge.classList.add('krx-network-conditional');
    svg.append(edge);
    return {edge,from,to,curve};
  });
  canvas.append(svg);

  graph.replaceChildren();
  graph.setAttribute('aria-label','한국장 자동 관찰·규칙 대체·에이전트 심층 검토');
  const header=el('div',null,'krx-network-tools');
  const intro=el('div',null,'krx-network-intro');
  intro.append(el('strong','한국 주식 분석 맵'),el('span','보유 전 종목을 점검한 뒤 일반·긴급 관찰 또는 심층 검토로 나뉩니다.'));
  const view=el('div',null,'krx-network-view');
  view.setAttribute('role','group');
  view.setAttribute('aria-label','마인드맵 크기');
  const zoomButtons=[['전체 보기',false],['확대 보기',true]].map(([label,zoom])=>{
    const button=el('button',label,'krx-network-view-button');
    button.type='button';
    button.setAttribute('aria-controls',viewport.id);
    button.addEventListener('click',()=>setZoom(zoom,active||'gate'));
    view.append(button);
    return button;
  });
  header.append(intro,view);
  const hint=el('p',null,'krx-network-hint');
  hint.id='krx-network-hint';
  hint.setAttribute('role','status');
  const routes=el('nav',null,'krx-network-jumps');
  routes.setAttribute('aria-label','경로 바로가기');
  function focusVisible(target,block='nearest') {
    target.focus?.({preventScroll:true});
    target.scrollIntoView?.({block,inline:'nearest',behavior:'instant'});
  }
  function showOnMap(key) {
    if (active!==key) select(key);
    if (actual) center(key);
    focusVisible(controls.get(key));
  }
  for(const [key,label] of [
    ['gate','공통 점검'],['sonnet','일반 자동'],['opus','긴급 자동'],['rules','규칙 대체'],['reserve','에이전트 검토'],
  ]) {
    const target=el('button',label,'krx-network-jump');
    target.type='button';
    target.style.setProperty('--branch-tone',paint[krxFlowLayout[key][2]]);
    target.setAttribute('aria-controls',viewport.id);
    target.addEventListener('click',()=>showOnMap(key));
    jumpButtons.set(key,target);
    routes.append(target);
  }
  const importLink=el('a','기록 불러오기','krx-network-import');
  importLink.href='/?view=latest-decision';
  importLink.dataset.deskRoute='latest-decision';
  routes.append(importLink);

  const routeReview=el('details',null,'krx-network-steps');
  routeReview.append(el('summary','심층 검토 순서 따라가기'),
    el('p','30분 예약은 관찰 파일에서 끝납니다. 별도로 시작한 심층 검토는 에이전트가 진행합니다. 원본 점검 파일이 없으면 점검 상태만 남깁니다. 이 화면에서 기록을 불러와도 점검·모델·주문을 실행하지 않습니다.'),
    el('p','조건을 충족했을 때의 진행 순서입니다. 실제 실행 또는 모의 변경을 보장하지 않습니다.'));
  for(const lane of deepReviewLanes){
    const heading=el('h4',lane.name);
    const ordered=el('ol',null,'krx-network-sequence');
    ordered.style.setProperty('--lane-tone',paint[lane.role]);
    for(const key of lane.nodes){
      const li=el('li');
      const button=el('button',portraitTitles[key]);
      button.type='button';
      button.setAttribute('aria-controls',viewport.id);
      button.addEventListener('click',()=>showOnMap(key));
      li.append(button);ordered.append(li);
    }
    routeReview.append(heading,ordered);
  }
  routeReview.append(el('p','일반 모의 비중 확대는 같은 검토권의 터미널 확인이 없으면 유지합니다. 검산 실패 시 기존 원장을 보존합니다.'));

  const selection=el('div',null,'krx-network-selection');
  const selectionStatus=el('p',null,'krx-network-selected');
  selectionStatus.setAttribute('role','status');
  const selectedTitle=el('strong',null,'krx-network-selected-title');
  selectionStatus.append(el('span','선택한 역할'),selectedTitle);
  const showDetail=el('button','역할 상세 보기','krx-network-pane-button');
  showDetail.type='button';
  showDetail.setAttribute('aria-controls','flow-details');
  const srTitle=el('h3',null,'krx-network-detail-title');
  srTitle.id='krx-network-detail-title';
  srTitle.tabIndex=-1;
  const revealDetails=()=>focusVisible(srTitle,'start');
  showDetail.addEventListener('click',revealDetails);
  selection.append(selectionStatus,showDetail);
  const detailsLive=details.getAttribute('aria-live');
  details.removeAttribute('aria-live');
  details.setAttribute('aria-labelledby',srTitle.id);
  for(const key of Object.keys(krxFlowNodes)) {
    const data=krxFlowNodes[key], role=krxFlowLayout[key][2];
    const button=el('button',null,'krx-network-node');
    button.type='button';
    button.id='krx-flow-'+(previousAnchors[key]||'button-'+key);
    button.dataset.flowNode=key;
    button.style.setProperty('--node-tone',paint[role]);
    paintNodeName(key,button);
    button.setAttribute('aria-controls','flow-details');
    button.setAttribute('aria-pressed','false');
    button.append(el('span',data.tag,'krx-network-tag'),el('strong',data.label,'krx-network-node-title'),el('strong',portraitTitles[key],'krx-network-node-brief'),
      el('span',data.summary,'krx-network-summary'));
    button.addEventListener('click',()=>select(key));
    button.addEventListener('focus',()=>{
      if(previousAnchors[key] && globalThis.location?.hash==='#'+button.id && active!==key) select(key);
    });
    controls.set(key,button);
    canvas.append(button);
  }

  function relation(label,links,otherEnd) {
    if (!links.length) return null;
    const group=el('div',null,'krx-network-relation');
    const heading=el('h4',label), list=el('ul');
    for (const link of links) {
      const key=link[otherEnd];
      const li=el('li'), button=el('button',krxFlowNodes[key].label,'krx-network-detail-link');
      button.type='button';
      button.addEventListener('click',()=>{
        select(key);
        revealDetails();
      });
      li.append(button,el('p',krxFlowLinkConditions[link.from+':'+link.to],'krx-network-relation-condition'));
      list.append(li);
    }
    group.append(heading,list);
    return group;
  }
  function select(key) {
    active=key;
    const data=krxFlowNodes[key];
    for (const [id,button] of controls) button.setAttribute('aria-pressed',String(id===key));
    for (const [id,button] of jumpButtons) {
      if(id===key) button.setAttribute('aria-current','true');
      else button.removeAttribute('aria-current');
    }
    for (const {edge,from,to} of wires) edge.dataset.connected=String(from===key||to===key);
    const body=el('div',null,'krx-network-detail-body');
    const overview=el('div',null,'krx-network-role');
    const tag=el('div',data.tag,'krx-network-detail-tag');
    const paneHeader=el('div',null,'krx-network-pane-header');
    const returnMap=el('button','지도에서 보기','krx-network-pane-button');
    returnMap.type='button';
    returnMap.setAttribute('aria-controls',viewport.id);
    returnMap.addEventListener('click',()=>showOnMap(key));
    selectedTitle.textContent=data.label;
    srTitle.textContent=data.label;
    paneHeader.append(tag,returnMap);
    overview.append(paneHeader,srTitle,el('p',data.detail));
    for(const line of [].concat(data.action||[])) {
      const command=el('p',null,'krx-network-command');
      command.append(el('code',line));
      overview.append(command);
    }
    if(key==='reserve'||key==='validate'){
      const notes=el('a','Made by human 지침 열기','krx-network-detail-link');
      notes.href='/?view=human-guide';notes.dataset.deskRoute='human-guide';overview.append(notes);
    }
    if(key==='gate'||key==='reserve') {
      const route=key==='gate'?'commands':'guide';
      const link=el('a',key==='gate'?'운용 명령 열기':'운영 지침 열기','krx-network-detail-link');
      link.href='/?view='+route;
      link.dataset.deskRoute=route;
      overview.append(link);
    }
    const neighbors=el('section',null,'krx-network-neighbors');
    neighbors.setAttribute('aria-label','연결 조건 · 실행 기록 아님');
    neighbors.append(el('p','연결 조건 · 실행 기록 아님','krx-network-relation-caption'));
    for (const group of [
      relation('받는 연결',wires.filter(w=>w.to===key),'from'),
      relation('보내는 연결',wires.filter(w=>w.from===key),'to'),
    ]) if(group) neighbors.append(group);
    body.append(overview,neighbors);
    details.replaceChildren(body);
  }
  function size() {
    if(mast) {
      const pinned=(globalThis.getComputedStyle?.(mast).position??'sticky')==='sticky';
      const clearance=(pinned?Math.ceil(mast.getBoundingClientRect().height):0)+12;
      graph.parentElement.style.setProperty('--network-scroll-clearance',clearance+'px');
    }
    // Use outer width so zoom and its own scrollbars don't change the layout.
    const available=viewport.offsetWidth||viewport.clientWidth||world.width;
    const canZoom=available<world.width;
    if (!canZoom) actual=false;
    view.hidden=!canZoom;
    zoomButtons[1].disabled=!canZoom;
    zoomButtons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===Number(actual))));
    const nextCompact=available<860;
    const box=nextCompact?portrait:world;
    if(compact!==nextCompact) {
      compact=nextCompact;
      canvas.dataset.compact=String(compact);
      svg.setAttribute('viewBox',`0 0 ${box.width} ${box.height}`);
      for(const {edge,from,to,curve} of wires) {
        edge.setAttribute('d',wirePath(from,to,compact?portraitCurves[from+':'+to]:curve,compact));
      }
      for(const [key,button] of controls) {
        paintNodeName(key,button);
        const [x,y]=(compact?portraitPositions:krxFlowLayout)[key];
        button.style.setProperty('--node-x',x+'px');
        button.style.setProperty('--node-y',y+'px');
        button.style.setProperty('--node-width',2*nodeRadius(key,compact)+'px');
      }
      canvas.style.setProperty('--world-width',box.width+'px');
      canvas.style.setProperty('--world-height',box.height+'px');
    }
    const fitScale=Math.min(compact?1.2:1,available/box.width);
    scale=actual?fitScale*1.55:fitScale;
    scene.style.setProperty('--map-width',box.width*scale+'px');
    scene.style.setProperty('--map-height',box.height*scale+'px');
    canvas.style.setProperty('--map-scale',String(scale));
    viewport.dataset.mode=actual?'actual':'fit';
    const mapHint=actual
      ? '확대 보기입니다. 지도를 밀거나 지도 영역에 초점을 두고 방향키로 이동하세요. Esc를 누르면 전체 보기로 돌아갑니다.'
      : (canZoom?'전체 보기입니다. ':'')+'역할을 누르면 연결 관계를 볼 수 있어요.';
    if(hint.textContent!==mapHint) hint.textContent=mapHint;
  }
  function center(key) {
    const [x,y]=(compact?portraitPositions:krxFlowLayout)[key];
    viewport.scrollTo?.({left:Math.max(0,x*scale-(viewport.clientWidth||0)/2),
      top:Math.max(0,y*scale-(viewport.clientHeight||0)/2),behavior:'instant'});
  }
  function setZoom(zoom,key) {
    actual=zoom;
    size();
    center(key);
  }
  // Reset a zoomed scroll region without Tab-ing through all map nodes to the toolbar.
  viewport.addEventListener('keydown',event=>{
    if(!actual||event.defaultPrevented||event.isComposing||event.key!=='Escape'||
      event.altKey||event.ctrlKey||event.metaKey||event.shiftKey) return;
    const target=event.target, key=target?.dataset?.flowNode;
    if(target!==viewport&&!controls.has(key)) return;
    event.preventDefault();
    setZoom(false,key||active||'gate');
    // Fit removes the internal scrollbar; keep the focused role visible in the page.
    if(key) focusVisible(target);
  });
  const paper=el('aside',null,'krx-network-paper');
  paper.setAttribute('aria-label','연결도와 별개인 5거래일 모의 검증');
  const paperOps=el('a','운영 상태 열기','krx-network-paper-link');
  paperOps.href='/?view=ops';
  paperOps.dataset.deskRoute='ops';
  paper.append(el('strong','별도: 모의 5거래일 검증'),
    el('span','저장된 로컬 자료를 검증합니다. 30분 관찰이나 이 연결도의 에이전트 결과 검산에서 이어지지 않습니다.'),paperOps);
  const research=el('aside',null,'krx-network-paper krx-network-research');
  research.setAttribute('aria-label','실운영과 분리된 전략 가설 검증');
  const researchLink=el('a','전략 실험실 열기','krx-network-paper-link');
  researchLink.href='./research.html';
  research.append(el('strong','별도: 연구 가설 → 모의 비교'),
    el('span','논문은 가설의 출발점입니다. 같은 종가에서 편입 수 대조군과 두 비용 가정을 비교하며, 결과는 에이전트 표결·비중 변경·주문으로 전달되지 않습니다.'),researchLink);
  const broker=el('aside',null,'krx-network-broker');
  broker.setAttribute('aria-label','실주문 연결 상태');
  broker.append(el('strong','현재 실주문 미연결'),el('span','분석·모의 검토 전용. 증권사로 주문을 전송하지 않습니다.'),
    el('span','별도 잔고 조회는 로컬에서 직접 요청하는 읽기 전용 기능입니다.'));
  const recorded=createFlowRecordsPanel(document,(nodes,playback)=>{
    if(badge.textContent!==playback.label)badge.textContent=playback.label;
    badge.title=playback.detail;
    badge.dataset.evidenceFreshness=playback.freshness;
    for(const [id,button] of controls) {
      const present=nodes.includes(id);
      button.dataset.recorded=String(present);
      paintNodeName(id,button);
    }
  });
  graph.append(header,hint,viewport,selection,routes,broker,recorded.panel,routeReview,paper,research);
  const key=el('ul',null,'krx-network-key');
  for (const [role,label] of Object.entries({common:'공통',ordinary:'일반',urgent:'긴급',rules:'규칙 대체',manual:'에이전트·판정'})) {
    const entry=el('li',label);
    entry.style.setProperty('--key-tone',paint[role]);
    key.append(entry);
  }
  legend.replaceChildren(key,el('span','실선: 기본 연결 · 점선: 대체 경로 또는 선택 단계'),el('span','화살표 끝이 다음 단계입니다. 이중 테두리만 가져온 파일의 기록입니다.'));
  details.hidden=false;
  const initial=Object.keys(previousAnchors).find(key=>globalThis.location?.hash==='#krx-flow-'+previousAnchors[key])||'gate';
  select(initial);
  setZoom(false,initial);
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>{
    const previous=compact;
    size();
    if(actual&&compact!==previous) center(active||'gate');
  }):null;
  observer?.observe(viewport);
  if(mast) observer?.observe(mast);
  return {updateRecords:recorded.update,destroy(){
    observer?.disconnect();
    graph.parentElement.style.removeProperty('--network-scroll-clearance');
    graph.replaceChildren();
    details.replaceChildren();
    details.removeAttribute('aria-labelledby');
    if(detailsLive!==null) details.setAttribute('aria-live',detailsLive);
    details.hidden=false;
  }};
}

let mounted, display;
export function updateFlow(mode, nextSnapshot, market, imported) {
  const graph=document.getElementById('flow-map');
  const details=document.getElementById('flow-details');
  const badge=document.getElementById('flow-state');
  const legend=graph?.parentElement.querySelector('.flow-legend');
  if (!graph || !details || !badge || !legend) return;
  const next=market==='US'?'US':'KRX';
  if (display!==next) {
    mounted?.destroy();
    display=next;
    badge.removeAttribute('title');
    delete badge.dataset.evidenceFreshness;
    graph.dataset.flowMarket=next;
    if (next==='US') {
      graph.setAttribute('aria-label','미국장 이전 모의 분석 전달 구조');
      legend.replaceChildren(el('span','실선 · 입력 또는 검토 전달'),el('span','점선 · 선택한 단계가 보내는 추가 정보'));
      mounted=mountLegacyFlow(graph,details,badge);
    } else {
      mounted=mountKrxFlow(graph,details,legend,badge);
    }
  }
  if (next==='US') mounted.update(mode,nextSnapshot);
  else mounted.updateRecords(imported?.records);
}
