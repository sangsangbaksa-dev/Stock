import {mountLegacyFlow} from './flow-legacy.js';
import {dailyUsage,krxSlotCaps} from './krx-budget.js';
import {maxKrxDebates,maxKrxHoldings} from './krx-sweep.js';

const item = (label, tag, summary, detail, action=null) => ({label,tag,summary,detail,action});
const slotLimit='30분 구간 상한 일반 '+krxSlotCaps.full+'회 / 긴급 '+krxSlotCaps.urgent+'회';
const dailyLimit='거래일 사용량은 주간 한도의 '+(dailyUsage.cap/100)+'% 보호 한도를 우선 적용합니다.';
export const krxFlowNodes = {
  data:item('공개 시장 데이터 점검','로컬 터미널','상장주 목록 · 완료 시세 · 관련 뉴스',
    '한국 주식 전체를 대상으로 연결된 국내 상장주 목록을 불러옵니다. 장외·비상장 주식은 검증된 시세가 없어 자동 분석에서 보류합니다. 신규 후보를 검토하기 전에 기존 보유나 모의 바스켓의 전 종목을 먼저 확인합니다. 완료 시세와 필수 일봉, 출처를 확인하며 오래되거나 상충하는 자료는 검토 근거로 쓰지 않습니다.','npm run kr:check'),
  gate:item('보유 전체 검증 후 검토','로컬 제한','보유 전체 · 운용 명령 · 비용·한도',
    '기존 보유 전체(최대 '+maxKrxHoldings+'종목), 또는 설정된 보유가 없으면 모의 바스켓 전 종목을 검증합니다. 일부 보유가 누락되거나 최신 완료 시세·필수 일봉·필요한 보유 비중을 확인할 수 없으면 모델을 호출하지 않습니다. 검증 후에도 운용 명령, 거래비용과 Claude 사용량 기준을 충족해야 합니다. '+dailyLimit),
  sonnet:item('일반 자동 관찰','Sonnet','짧은 관찰 메모',
    '일반 검토 조건과 예약 한도를 충족한 종목만 전달합니다. 긴급으로 분류됐거나 확인이 보류된 긴급 신호는 일반 경로에서 제외합니다. 사용량이 빠듯하면 한 종목만 확인합니다. '+slotLimit+'를 적용하며, 실제 부여 횟수는 사용량과 자료에 따라 더 적을 수 있습니다.'),
  opus:item('긴급 자동 관찰','Opus','독립 위험 확인 · 토론·배심 없음',
    '확인된 긴급 신호 중 검토권을 확보한 최대 한 종목만 독립적으로 위험을 확인합니다. 토론·배심은 생략하고, 긴급 검토가 막혀도 같은 신호를 일반 경로로 넘기지 않습니다. '+slotLimit+'를 적용하되, 예약 자동 실행은 일반과 긴급을 합쳐 구간당 최대 한 번입니다.'),
  watch:item('Claude 관찰 기록','읽기 전용','관찰 메모만 저장',
    '자동 결과에는 근거, 반대 가능성과 무효화 조건을 담습니다. 목표 비중도, 독립 배심 표도, 주문도 만들지 않습니다.','.watch.json'),
  rules:item('로컬 규칙 관찰','모델 미사용','자료 누락 · 급변 · 집중 점검',
    '보유 점검이 불완전하거나 구독 여유가 없거나 모델이 실패하면 최신 시세 여부, 급변 신호, 보유 비중과 업종 집중을 로컬에서 확인합니다. 추가 결제나 API, 다른 계정으로 전환하지 않습니다.','npm run kr:fallback -- 점검파일.json'),
  rulesDoc:item('규칙 관찰 기록','읽기 전용','비중 변경 없이 기록',
    '원본 점검 파일이 있을 때만 규칙 관찰을 저장합니다. 휴장·시세 오류로 점검 파일이 없으면 파일 대신 상태만 표시합니다. 수동 규칙 재검토에서 과거 시세를 현재 시세로 바꾸지 않습니다. 모의 비중 변경이나 배심을 만들지 않습니다.','.rules.json'),
  reserve:item('수동 검토권 확보','요청 시','종목·비용·예산 확인',
    '보유 전체 검증이 끝나고 일반 또는 긴급 검토권을 확보한 회차만 허용된 종목과 범위에서 진행합니다. 검토권이 없으면 수동 경로를 여기서 종료합니다. 긴급 검토권이 없으면 해당 신호를 일반 검토로 넘기지 않습니다. 수동 검토권은 하나씩 순차로 확보하며, 직전 검토 종료 뒤 실제 /usage를 갱신해야 다음 검토권을 확인할 수 있습니다. 같은 검토를 중복 실행하거나 지난 구간을 소급 실행하지 않습니다. '+slotLimit+'는 부여 상한이며 실제 부여 수는 더 적을 수 있습니다. '+dailyLimit,['npm run kr:claim -- full "점검파일.json"','npm run kr:claim -- urgent "점검파일.json"']),
  triage:item('일반 후보 선별','Opus','토론 후보 0~'+maxKrxDebates+'종목',
    '보유 전체 확인 후 일반 검토권을 받은 종목 중, 유지 판단을 바꿀 만한 근거가 있는 후보만 최대 '+maxKrxDebates+'종목까지 선별합니다. 후보가 0종목이면 토론·배심과 후속 모델 호출을 생략합니다.','debate-triage'),
  debate:item('일반 토론','수동 검토','변경안과 기존 비중 유지 비교',
    '선별된 종목마다 비중 변경을 뒷받침하는 근거와 유지 쪽의 가장 강한 반론을 대조합니다. 두 판단을 가를 관측과 무효화 조건을 남깁니다. 한 기사나 공시를 여러 곳에서 인용해도 원출처는 하나입니다.'),
  jury:item('일반 독립 배심','별도 세션','증거 · 위험 · 반론',
    '토론한 후보에 대해 별도 세션에서 이미 확보한 역할별 표만 사용합니다. 모의 비중을 바꾸려면 같은 방향의 독립 표 2개와 비용 기준이 필요합니다.'),
  risk:item('긴급 독립 위험 검토','별도 확인','토론·배심 대신 위험 확인',
    '확인된 긴급 신호 중 최대 한 종목을 독립 경로에서 검토합니다. 토론·배심은 생략하지만 반대 근거, 최신 시세와 거래비용은 확인합니다. 승인한 목표 비중을 기록하고 변경안과 대조합니다. 검토가 막혀도 일반 경로로 넘기지 않습니다.'),
  fable:item('모의 최종 판단','Fable','유지 또는 모의 비중안',
    '비중을 변경할 근거가 남았을 때만 최종 판단을 맡깁니다. 검토권, 비용, 신선도나 필요한 의견이 부족하면 기존 비중을 유지합니다. 실주문을 만들지 않습니다.'),
  validate:item('수동 결과 검산','로컬 검증','검토권 · 시세 · 비용 · 비중',
    '변경안과 유지 결과 모두 원본 점검과 검토권을 대조합니다. 비중을 바꿀 때는 당시 시세, 근거와 비용, 종목·업종 및 현금 한도를 추가로 확인합니다.','npm run kr:validate -- 결과.json 점검파일.json'),
  hold:item('비중 유지','추가 호출 없음','변경 근거가 부족하면 종료',
    '후보가 없거나 독립 의견·비용 기준을 충족하지 못하면 기존 비중을 유지합니다. 검토권이 있는 수동 유지 결과도 원장에 남기려면 검산을 거칩니다.'),
  saved:item('모의 판정 기록','검산 통과','유지 또는 승인된 비중 변경',
    '수동 점검 결과를 회차별 원장에 저장합니다. 같은 결과를 다시 검산하면 기존 기록을 확인할 수 있습니다.'),
  rejected:item('기존 원장 보존','검산 실패','새 판정 기록 없음',
    '자료가 오래됐거나 승인 비중이 다르거나 검토권이 없으면 원장을 갱신하지 않습니다. 자동·규칙 관찰은 각 관찰 파일에 남습니다.'),
  report:item('선택: 최종 보고','Opus','요청 시 검산한 근거 요약',
    '기본 흐름에는 보고 모델 호출이 없습니다. 요청이 있을 때만 계좌 정보가 없는 검토 메모를 요약합니다. 비중·원장을 수정하거나 주문하지 않습니다.','closing-reporter')
};

export const krxFlowRoutes = {
  shared:['data','gate'],
  automatic:[['sonnet'],['opus']],
  watch:['watch'],
  rules:['rules','rulesDoc'],
  reserve:['reserve'],
  manual:[['triage','debate','jury'],['risk']],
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
        const link=el('a','운용 명령 열기','krx-flow-jump');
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
      if (labels) branch.append(el('h4',labels[index],'krx-flow-fork-label'));
      branch.append(steps(review));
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
  const switchpoint=el('p','보유 전체 점검 후 경로 선택','krx-flow-fanout');
  switchpoint.id='krx-flow-route-switch';
  const paths=el('div',null,'krx-flow-lanes');
  paths.setAttribute('role','group');
  paths.setAttribute('aria-labelledby',switchpoint.id);
  paths.append(lane('auto','01','Claude 자동 관찰','예약 자동 실행은 일반·긴급 합쳐 30분 구간당 최대 1회',[
    forks(krxFlowRoutes.automatic,['일반 허용 슬롯','긴급 신호 · 독립 경로']),
    el('p','성공한 응답만 저장','krx-flow-merge'),steps(krxFlowRoutes.watch),
    el('p','긴급 검토가 막히면 해당 신호를 일반 관찰로 넘기지 않고 모델 없이 계속합니다.','krx-flow-stop')
  ]),lane('rules','02','모델 없이 계속','보유 미검증 · 한도 · 호출 실패 · 규칙 모드',[
    steps(krxFlowRoutes.rules)
  ]),lane('manual','03','수동 모의 검토','요청 시 하나씩 순차 검토 · 종료 후 실제 사용량 갱신',[
    steps(krxFlowRoutes.reserve),
    el('p','일반 또는 긴급 검토','krx-flow-merge'),
    forks(krxFlowRoutes.manual,['일반: 토론 0~'+maxKrxDebates+'종목','긴급: 별도 위험 확인']),
    el('p','근거에 따라 판단','krx-flow-merge'),
    forks(krxFlowRoutes.decision,['변경 근거 충족','후보 없음 · 근거 부족']),
    el('p','수동 결과를 기록할 때','krx-flow-merge'),
    steps(krxFlowRoutes.final),
    el('p','검산 결과','krx-flow-merge'),
    forks(krxFlowRoutes.outcomes)
  ]));
  const broker=el('aside',null,'krx-flow-broker');
  broker.setAttribute('aria-label','실주문 연결 상태');
  broker.append(el('strong','현재 실주문 미연결'),el('p','현재 분석과 모의 검토만 제공하며, 증권사 주문 전송 기능은 연결되지 않았습니다.'));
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
      legend.replaceChildren(el('span','실선 · 입력 또는 검토 전달'),el('span','점선 · 선택한 단계가 보내는 추가 정보'));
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
