import {mountLegacyFlow} from './flow-legacy.js';
import {krxBudgetCaps} from './krx-budget.js';

const item = (label, tag, summary, detail, action=null) => ({label,tag,summary,detail,action});
export const krxFlowNodes = {
  data:item('공개 시장 데이터 점검','로컬 터미널','상장주 목록 · 완료 시세 · 관련 뉴스',
    '코스피·코스닥·코넥스 상장주 전체를 1차 선별합니다. 장중에는 보유종목과 제한된 신규 후보의 최신 완결 30분봉과 직전 거래일 일봉, 출처와 확인 시각을 확인합니다. 오래되거나 상충하는 시세는 검토 근거로 쓰지 않습니다.','npm run kr:check'),
  gate:item('검토 가능 여부 확인','로컬 제한','사용자 명령 · 시세 · 비용 · 구독',
    '로컬에서 적용한 사용자 명령, 시세 상태, 거래비용과 Claude 사용량을 함께 확인합니다. 긴급만 설정하면 확인된 긴급 신호만, 규칙 관찰만 설정하면 Claude를 부르지 않습니다. 사용량이 부족하면 일반 검토를 한 종목으로 줄이고, 긴급에도 여유가 없으면 모델 호출을 생략합니다.'),
  sonnet:item('일반 자동 관찰','Sonnet','짧은 관찰 메모',
    '일반 검토 조건과 예약 한도를 충족한 종목만 전달합니다. 사용량이 빠듯하면 한 종목만 확인합니다. 설정상 일반 자동 호출은 한국 거래일 하루 최대 '+krxBudgetCaps.full+'회입니다.'),
  opus:item('긴급 자동 관찰','Opus','확인된 급변·주요 뉴스',
    '새 급변이나 뉴스가 확인되고 긴급 검토권을 확보한 경우에만 먼저 검토합니다. 한국 거래일 하루 최대 '+krxBudgetCaps.urgent+'회, 일반과 합쳐 같은 슬롯에서 최대 한 번만 모델을 호출합니다.'),
  watch:item('Claude 관찰 기록','읽기 전용','관찰 메모만 저장',
    '자동 결과에는 근거, 반대 가능성과 무효화 조건을 담습니다. 목표 비중도, 독립 배심 표도, 주문도 만들지 않습니다.','.watch.json'),
  rules:item('로컬 규칙 관찰','모델 미사용','시세 누락 · 긴급 신호 · 집중 점검',
    '구독 여유가 없거나 모델이 실패해도 최신 시세 여부, 급변 신호, 보유 비중과 업종 집중을 로컬에서 확인합니다. 추가 결제나 API, 다른 계정으로 전환하지 않습니다.','npm run kr:fallback -- 점검파일.json'),
  rulesDoc:item('규칙 관찰 기록','읽기 전용','비중 변경 없이 기록',
    '원본 점검 파일이 있을 때만 규칙 관찰을 저장합니다. 휴장·시세 오류로 점검 파일이 없으면 파일 대신 상태만 표시합니다. 수동 규칙 재검토에서 과거 시세를 현재 시세로 바꾸지 않습니다. 모의 비중 변경이나 배심을 만들지 않습니다.','.rules.json'),
  reserve:item('수동 검토권 확보','사용자 요청','종목·비용·예산 확인',
    '사용자가 일반 또는 긴급 검토를 선택합니다. 검토권을 확보한 회차만, 허용된 종목과 토론 범위에서 진행합니다. 필요 근거가 없으면 기존 모의 비중을 유지합니다.',['npm run kr:claim -- full "점검파일.json"','npm run kr:claim -- urgent "점검파일.json"']),
  triage:item('일반 후보 선별','Opus','토론 후보 최대 2종목',
    'Opus가 기존 유지 판단을 바꿀 만한 관측이 있는 후보만 선별합니다. 모두 유지라면 후속 모델을 부르지 않습니다.','debate-triage'),
  jury:item('일반 독립 배심','별도 세션','증거 · 위험 · 반론',
    '선별을 통과한 후보만 토론하고, 실제로 분리해 실행한 역할의 표만 남깁니다. 모의 비중을 바꾸려면 같은 방향의 독립 표 2개와 비용 기준이 필요합니다.'),
  risk:item('긴급 독립 위험 검토','별도 확인','토론·배심 대신 위험 확인',
    '확인된 긴급 신호 한 종목을 대상으로 반대 근거와 위험을 검토합니다. 토론·배심은 생략해도 별도 위험 검토, 최신 시세와 거래비용 기준은 적용합니다.'),
  fable:item('모의 최종 판단','Fable','유지 또는 모의 비중안',
    '비중을 변경할 근거가 남았을 때만 최종 판단을 맡깁니다. 검토권, 비용, 신선도나 필요한 의견이 부족하면 기존 비중을 유지합니다. 실주문을 만들지 않습니다.'),
  validate:item('결과 검산과 저장','로컬 검증','시세·근거·비중·현금 확인',
    '원래 점검 범위와 확정 시점 시세, 증거·비용, 집중 한도를 검증합니다. 통과한 모의 결과만 저장하고 사용자가 대시보드에서 불러올 수 있습니다.','npm run kr:validate -- 결과.json 점검파일.json'),
  hold:item('유지 · 검토 종료','추가 호출 없음','근거 부족 또는 검산 불합격',
    '검토권을 얻지 못하거나 새 근거, 독립 의견, 비용 검산 중 하나라도 부족하면 모의 비중을 그대로 두고 해당 변경안을 마칩니다.'),
  report:item('선택: 최종 보고','Opus','요청 시 검산한 근거 요약',
    '기본 흐름에는 보고 모델 호출이 없습니다. 사용자가 원할 때 계좌 정보가 없는 검토 메모를 요약합니다. 비중·원장을 수정하거나 주문하지 않습니다.','closing-reporter')
};

export const krxFlowRoutes = {
  shared:['data','gate'],
  automatic:[['sonnet'],['opus']],
  watch:['watch'],
  rules:['rules','rulesDoc'],
  reserve:['reserve'],
  manual:[['triage','jury'],['risk']],
  final:['fable','validate'],
  hold:['hold'],
  optional:['report']
};

function el(tag, content, css) {
  const result = document.createElement(tag);
  if (content) result.textContent = content;
  if (css) result.className = css;
  return result;
}

function mountKrxFlow(graph, details, legend) {
  const controls = new Map();
  let active=null;

  function select(key) {
    const selected=controls.get(key);
    const repeated=active===key;
    if (active!==null) {
      const previous=controls.get(active);
      previous.button.setAttribute('aria-expanded','false');
      previous.panel.hidden=true;
    }
    active=repeated?null:key;
    if (active===null) return;
    selected.button.setAttribute('aria-expanded','true');
    selected.panel.hidden=false;
  }

  function steps(keys, horizontal=false) {
    const list=el('ol',null,horizontal?'krx-flow-steps krx-flow-horizontal':'krx-flow-steps');
    for (const key of keys) {
      const data=krxFlowNodes[key], li=el('li',null,'krx-flow-step'), button=el('button',null,'krx-flow-node');
      const panel=el('div',null,'krx-flow-details');
      panel.id='krx-flow-panel-'+key;
      panel.hidden=true;
      button.type='button';
      button.id='krx-flow-button-'+key;
      button.dataset.flowNode=key;
      button.setAttribute('aria-controls',panel.id);
      button.setAttribute('aria-expanded','false');
      panel.setAttribute('aria-labelledby',button.id);
      button.append(el('span',data.tag,'krx-flow-tag'),el('strong',data.label),el('span',data.summary,'krx-flow-summary'));
      button.addEventListener('click',()=>select(key));
      panel.append(el('p',data.detail));
      for(const line of [].concat(data.action||[])) {
        const command=el('p',null,'krx-flow-command');
        command.append(el('code',line));
        panel.append(command);
      }
      if (key==='gate') {
        const link=el('a','사용자 명령 열기','krx-flow-jump');
        link.href='/?view=commands';
        link.dataset.deskRoute='commands';
        panel.append(link);
      }
      if (key==='reserve') {
        const link=el('a','운영 지침 열기','krx-flow-jump');
        link.href='/?view=guide';
        link.dataset.deskRoute='guide';
        panel.append(link);
      }
      controls.set(key,{button,panel});
      li.append(button,panel);
      list.append(li);
    }
    return list;
  }

  function forks(reviews, labels) {
    const group=el('div',null,'krx-flow-forks');
    reviews.forEach((review,index)=>{
      const branch=el('div',null,'krx-flow-fork');
      branch.append(el('h4',labels[index],'krx-flow-fork-label'),steps(review));
      group.append(branch);
    });
    return group;
  }

  function identify(heading, section) {
    heading.id='krx-flow-'+section;
    heading.tabIndex=-1;
    return heading;
  }

  function lane(which, index, name, rule, children) {
    const region=el('section',null,'krx-flow-lane');
    region.dataset.lane=which;
    const heading=identify(el('h3',name),which);
    region.setAttribute('aria-labelledby',heading.id);
    const header=el('header',null,'krx-flow-lane-head');
    const number=el('span',index,'krx-flow-lane-number');
    number.setAttribute('aria-hidden','true');
    header.append(number,heading);
    region.append(header,el('p',rule,'krx-flow-rule'),...children);
    return region;
  }

  graph.replaceChildren();
  graph.setAttribute('aria-label','한국장 자동·규칙·수동 분석 경로');
  details.hidden=true;
  const common=el('section',null,'krx-flow-common');
  const commonHeading=identify(el('h3','공통 점검'),'common');
  common.setAttribute('aria-labelledby',commonHeading.id);
  common.append(commonHeading,steps(krxFlowRoutes.shared,true));
  const switchpoint=el('p','점검 결과에 따라 경로 선택','krx-flow-fanout');
  switchpoint.id='krx-flow-route-switch';
  const paths=el('div',null,'krx-flow-lanes');
  paths.setAttribute('role','group');
  paths.setAttribute('aria-labelledby',switchpoint.id);
  paths.append(lane('auto','01','Claude 자동 관찰','일반 또는 긴급 한 경로 · 슬롯당 모델 최대 1회',[
    forks(krxFlowRoutes.automatic,['일반 허용 슬롯','확인된 긴급 신호 우선']),
    el('p','성공한 응답만 저장','krx-flow-merge'),steps(krxFlowRoutes.watch),
    el('p','긴급 검토권이 없으면 허용된 일반 슬롯만 사용합니다. 둘 다 불가하면 모델 없이 계속합니다.','krx-flow-stop')
  ]),lane('rules','02','모델 없이 계속','한도 부족 · 호출 실패 · 규칙 모드 선택',[
    steps(krxFlowRoutes.rules)
  ]),lane('manual','03','수동 모의 검토','요청과 검토권이 있을 때만 · 근거 없으면 유지',[
    steps(krxFlowRoutes.reserve),
    el('p','일반 또는 긴급 검토','krx-flow-merge'),
    forks(krxFlowRoutes.manual,['일반: 새 근거가 있어야 토론·배심','긴급: 별도 위험 확인']),
    el('p','변경 근거가 남은 경우만 진행','krx-flow-merge'),
    steps(krxFlowRoutes.final,true),
    el('p','검토권·새 근거·검산 기준이 부족할 때','krx-flow-stop krx-flow-exit-label'),
    steps(krxFlowRoutes.hold)
  ]));
  const broker=el('aside',null,'krx-flow-broker');
  broker.setAttribute('aria-label','실주문 안내');
  broker.append(el('strong','실주문은 연결도 밖에서'),el('p','필요한 주문은 사용자가 증권사에서 직접 제출합니다. Claude와 이 대시보드는 주문을 전송하지 않습니다.'));
  const optional=el('aside',null,'krx-flow-optional');
  optional.append(el('h3','요청한 경우에만'),steps(krxFlowRoutes.optional));
  const jumpNav=el('nav',null,'krx-flow-shortcuts');
  jumpNav.setAttribute('aria-label','연결도 구간 바로가기');
  for (const [id,label] of [
    ['common','공통 점검'],['auto','Claude 자동 관찰'],['rules','모델 없는 관찰'],['manual','수동 모의 검토'],
  ]) {
    const link=el('a',label,'krx-flow-jump');
    link.href='#krx-flow-'+id;
    jumpNav.append(link);
  }
  const importLink=el('a','결과 불러오기','krx-flow-jump');
  importLink.href='/?view=latest-decision';
  importLink.dataset.deskRoute='latest-decision';
  jumpNav.append(importLink);
  const footer=el('div',null,'krx-flow-footer');
  footer.append(optional,broker);
  graph.append(jumpNav,common,switchpoint,paths,footer);
  legend.replaceChildren(el('span','단계를 누르면 세부 역할을 볼 수 있습니다.'),el('span','이 도식은 실행 구조이며, 이번 회차 실행 기록이 아닙니다.'));
  return { destroy(){ graph.parentElement.append(details); graph.replaceChildren(); details.replaceChildren(); details.hidden=false; }};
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
    graph.dataset.flowMarket=next;
    if (next==='US') {
      graph.setAttribute('aria-label','미국장 이전 모의 분석 전달 구조');
      legend.replaceChildren(el('span','실선 · 입력 또는 검토 전달'),el('span','점선 · 선택 단계의 추가 전달 경로'));
      mounted=mountLegacyFlow(graph,details,badge);
    } else {
      mounted=mountKrxFlow(graph,details,legend);
    }
  }
  if (next==='US') mounted.update(mode,nextSnapshot);
  else {
    const kind=mode!=='desktop' || !nextSnapshot ? null :
      imported?.state==='error' ? '불러온 기록: 점검 실패' :
      imported?.state!=='complete' ? null :
      imported.observationOnly===true ?
        (imported.ruleBased===true?'불러온 기록: 규칙 관찰':'불러온 기록: 비중 변경 없는 관찰') :
        '불러온 기록: 모의 분석';
    const label=kind ?? '한국장 · 실행 구조';
    if (badge.textContent!==label) badge.textContent=label;
  }
}
