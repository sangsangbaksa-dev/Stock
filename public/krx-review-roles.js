const role=(name,label,model,effort,task)=>Object.freeze({name,label,model,effort,task});
export const krxReviewRoles=Object.freeze({
  coordinator:role('krx-review-coordinator','심층 검토 총괄','Sonnet','low','확인한 보유 전체와 로컬 운용 명령을 대조하고, 적격 검토권과 역할을 연결합니다.'),
  triage:role('debate-triage','일반 후보 선별','Opus','high','검토권에 담긴 보유 전체와 후보를 확인하고 배심에 올릴 종목을 0~5개로 줄입니다.'),
  midterm:role('krx-midterm-analyst','중기 매매 의견','Fable','high','배심 의견이 갈려 토론을 열 때만 부릅니다. 해당 종목의 뉴스·공시와 검산된 전략 기록으로 수 주~수 개월 의견을 냅니다. 표가 아니며 미검증 의견으로 확대를 승인하지 않습니다.'),
  pro:role('krx-debate-pro','변경안 찬성','Fable','high','배심 의견이 갈렸을 때만 부릅니다. 동일 시점의 확인된 자료로 변경안의 근거, 비용과 무효화 조건을 작성합니다.'),
  con:role('krx-debate-con','반대 토론 · 유지안','Fable','high','별도 세션에서 유지안의 가장 강한 반론과 다른 설명을 검토합니다.'),
  evidence:role('evidence-juror','증거 배심','Opus','high','상시 배심입니다. 출처, 관측 시점, 재현 가능성을 판단합니다. 같은 원출처를 독립 근거로 중복 계산하지 않습니다.'),
  risk:role('risk-juror','위험 배심','Opus','high','상시 배심입니다. 비용, 종목·업종 집중과 손실 가능성, 승인된 범위를 확인합니다.'),
  counter:role('countercase-juror','반론 배심','Opus','high','상시 배심입니다. 가장 강한 반례와 다른 설명을 찾고, 언제 판단을 뒤집어야 하는지 따로 검토합니다.'),
  emergency:role('krx-urgent-risk','긴급 독립 위험','Fable','high','시작을 기록한 적격 한 종목만 검토합니다. 일반 토론·배심을 사용하지 않습니다.'),
  judge:role('final-judge','모의 최종 판단','Fable','high','한도·증거가 허용할 때만 모의 비중안을 판단합니다. 부족하면 유지하고 실제 주문을 내지 않습니다.'),
  validate:role('kr:validate','원장 기록 검산','local','deterministic','검토권·최신 시세·비용·보유·현금 조건을 검산합니다. 통과한 모의 결과만 기록합니다.'),
  scenario:role('krx-scenario-analyst','사전 주가 시나리오','Fable','high','당시 확인된 자료로 상승·횡보·하락 조건과 무효화 기준을 정리합니다.'),
  news:role('krx-news-analyst','뉴스·공시 분석','Fable','high','원출처, 최초 확인 시각, 정정 여부와 종목 연결을 점검합니다.'),
  outcome:role('krx-outcome-analyst','성공·실패 요인','Fable','high','검산된 모의 결과를 바탕으로 신호·시장·비용·체결의 영향을 구분합니다.'),
  strategy:role('krx-strategy-analyst','전략 분석·다음 검증','Fable','high','별도 요청이 있을 때 검산된 모의 기록의 비용·표본 부족·반례를 분석합니다. 전략이나 원장을 자동으로 바꾸지 않습니다.'),
  report:role('closing-reporter','선택 보고','Opus','low','별도 요청이 있을 때 확정된 근거만 요약합니다. 원장이나 비중을 바꾸지 않습니다.'),
});
const planned=[
  {label:'30분 예약 관찰',tone:'#87d4ff',roles:[
    role('scheduled-normal','일반 자동 관찰','Sonnet',null,'일반 경로는 관찰 메모만 작성합니다. 나중에 이용할 독립 배심 표나 비중안이 아닙니다.'),
    role('scheduled-urgent','긴급 자동 관찰','Opus',null,'적격 긴급 신호 최대 한 종목의 위험만 관찰합니다. 같은 신호를 일반으로 보내지 않습니다.'),
    role('scheduled-rules','로컬 규칙 대체','local','deterministic','권한이나 예산이 없을 때는 유효한 로컬 원본이 있는 범위에서만 규칙으로 관찰합니다.'),
  ]},
  {label:'일반 심층 · 상시 배심 3명',tone:'#8fcaec',roles:['coordinator','triage','evidence','risk','counter'].map(k=>krxReviewRoles[k])},
  {label:'의견 갈릴 때만 · 토론',tone:'#9cc3c9',roles:['midterm','pro','con'].map(k=>krxReviewRoles[k])},
  {label:'긴급 · 판정과 검산',tone:'#d3b7f1',roles:['emergency','judge','validate'].map(k=>krxReviewRoles[k])},
  {label:'선택 · 페이블 연구와 보고',tone:'#b9b5e2',roles:['scenario','news','outcome','strategy','report'].map(k=>krxReviewRoles[k])},
];
export const krxReviewTeamGroups=Object.freeze(planned.map(group=>Object.freeze({...group,roles:Object.freeze(group.roles)})));
