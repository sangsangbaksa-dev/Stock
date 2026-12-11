// Shared state for the agent activity observatory (2D map + 3D orbit).
// Pure functions only: no DOM, no network. Live data comes from the local
// kr:office stream (allowlisted role/kind/time metadata, never transcripts).
import {officeRoles,readOfficeSnapshot,reduceOffice,officeAllRuns} from './office-state.js';

export const TEAMS=Object.freeze({
  input:{label:'입력·예약',color:'#87d4ff'},
  lead:{label:'총괄',color:'#eef1f6'},
  triage:{label:'선별',color:'#6ee7c8'},
  debate:{label:'토론',color:'#ffb547'},
  jury:{label:'배심',color:'#a48bff'},
  judge:{label:'판정',color:'#ffd98e'},
  check:{label:'검산',color:'#9be37a'},
  urgent:{label:'긴급',color:'#ff6bd6'},
  report:{label:'보고',color:'#c7cfdd'},
});

// angle (deg), radius, height place a station in the 3D orbit.
// col/row place it in the 2D map (columns = pipeline stages, left to right).
const layout={
  'session':{team:'input',short:'세션',angle:0,radius:0,height:4.4,col:0,row:1},
  'scheduled-normal':{team:'input',short:'일반 예약',angle:-28,radius:7.2,height:0.5,col:0,row:0},
  'scheduled-urgent':{team:'input',short:'긴급 예약',angle:-62,radius:7.4,height:0.5,col:0,row:3},
  'krx-review-coordinator':{team:'lead',short:'총괄',angle:0,radius:0,height:1.4,col:1,row:1},
  'debate-triage':{team:'triage',short:'선별',angle:10,radius:3.4,height:0.9,col:2,row:1},
  'krx-midterm-analyst':{team:'triage',short:'중기',angle:28,radius:6.2,height:1.6,col:2,row:2.4},
  'krx-debate-pro':{team:'debate',short:'찬성',angle:44,radius:4.8,height:1.1,col:3,row:0.4},
  'krx-debate-con':{team:'debate',short:'반대',angle:74,radius:4.8,height:1.1,col:3,row:1.6},
  'evidence-juror':{team:'jury',short:'증거',angle:112,radius:5.4,height:1.3,col:4,row:0},
  'risk-juror':{team:'jury',short:'위험',angle:138,radius:5.4,height:1.3,col:4,row:1},
  'countercase-juror':{team:'jury',short:'반론',angle:164,radius:5.4,height:1.3,col:4,row:2},
  'final-judge':{team:'judge',short:'최종',angle:222,radius:4.6,height:1.0,col:5,row:1},
  'kr:validate':{team:'check',short:'검산',angle:252,radius:3.6,height:0.7,col:6,row:1},
  'krx-scenario-analyst':{team:'report',short:'사전 시나리오',angle:326,radius:7.2,height:1.2,col:7,row:0},
  'krx-news-analyst':{team:'report',short:'뉴스·공시',angle:350,radius:6.0,height:1.3,col:6,row:0},
  'krx-outcome-analyst':{team:'report',short:'성공·실패',angle:264,radius:6.4,height:1.1,col:7,row:3},
  'krx-strategy-analyst':{team:'report',short:'전략 복기',angle:302,radius:4.4,height:0.9,col:7,row:2},
  'closing-reporter':{team:'report',short:'보고',angle:280,radius:4.4,height:0.9,col:7,row:1},
  'krx-urgent-risk':{team:'urgent',short:'긴급 위험',angle:318,radius:5.6,height:1.2,col:3,row:3},
};
const validateRole={name:'kr:validate',label:'원장 기록 검산',model:'local',effort:'deterministic',
  task:'검토권·최신 시세·비용·보유·현금 조건을 로컬에서 검산합니다. 모델 호출이 아닙니다.'};
export const STATIONS=Object.freeze([...officeRoles,validateRole].filter(r=>layout[r.name]).map(r=>Object.freeze({
  id:r.name,label:r.label,model:r.model,task:r.task,...layout[r.name],color:TEAMS[layout[r.name].team].color,
})));
export const stationById=new Map(STATIONS.map(s=>[s.id,s]));
export const STAGES=Object.freeze(['입력','총괄','선별','토론','배심','판정','검산','보고']);

// Edges that the pipeline can use; drawn faintly even when idle.
export const ROUTES=Object.freeze([
  ['session','krx-review-coordinator'],['scheduled-normal','krx-review-coordinator'],['scheduled-urgent','krx-urgent-risk'],
  ['krx-review-coordinator','debate-triage'],['debate-triage','krx-midterm-analyst'],['krx-midterm-analyst','krx-debate-pro'],['krx-midterm-analyst','krx-debate-con'],['debate-triage','krx-debate-pro'],['debate-triage','krx-debate-con'],
  ['krx-debate-pro','evidence-juror'],['krx-debate-con','risk-juror'],['krx-debate-con','countercase-juror'],
  ['evidence-juror','final-judge'],['risk-juror','final-judge'],['countercase-juror','final-judge'],
  ['krx-review-coordinator','krx-urgent-risk'],['krx-urgent-risk','final-judge'],
  ['final-judge','kr:validate'],['kr:validate','closing-reporter'],['kr:validate','krx-strategy-analyst'],
]);

// Simulated round for the public page. Captions describe what each role is
// for; they are not market data and never name a real symbol.
const plan=[
  [0.0,'session','start','터미널에서 심층 검토 시작'],
  [1.0,'krx-review-coordinator','start','점검 파일·검토권 확인'],
  [2.6,'krx-review-coordinator','work','보유 전체와 후보 목록 대조'],
  [4.4,'krx-review-coordinator','handoff','선별에 screening 요약만 전달','debate-triage'],
  [5.2,'debate-triage','start','토론 후보 0~5개로 축소'],
  [7.0,'debate-triage','work','거래량·1% 변동 근거 확인'],
  [7.6,'debate-triage','handoff','후보 2개 → 중기 의견','krx-midterm-analyst'],
  [7.9,'krx-midterm-analyst','start','뉴스·공시와 검증 기록으로 중기 의견'],
  [8.8,'krx-midterm-analyst','end','미검증 의견 · 표 아님'],
  [9.2,'debate-triage','handoff','후보 2개 → 찬반 토론','krx-debate-pro'],
  [9.4,'debate-triage','handoff','같은 후보를 반대측에도 전달','krx-debate-con'],
  [10.0,'krx-debate-pro','start','변경안 근거·비용·무효화 조건'],
  [10.4,'krx-debate-con','start','유지안의 가장 강한 반론'],
  [12.0,'krx-debate-pro','work','비용+안전 여유 이상 이점인지 계산'],
  [13.0,'krx-debate-con','work','같은 원출처 재인용 여부 확인'],
  [15.6,'krx-debate-pro','handoff','변경안 → 증거 배심','evidence-juror'],
  [16.0,'krx-debate-con','handoff','반론 → 위험 배심','risk-juror'],
  [16.3,'krx-debate-con','handoff','반론 → 반론 배심','countercase-juror'],
  [17.0,'evidence-juror','start','원출처·관측 시각 감사'],
  [17.3,'risk-juror','start','집중도·하방 위험 확인'],
  [17.6,'countercase-juror','start','대안 가설 검토'],
  [19.4,'risk-juror','work','종목·업종 30% 한도 검산'],
  [20.4,'evidence-juror','work','OpenDART 공시 동결 여부'],
  [21.6,'countercase-juror','work','판단을 뒤집을 관측 정리'],
  [23.6,'evidence-juror','handoff','독립 표 1 → 최종','final-judge'],
  [24.0,'risk-juror','handoff','독립 표 2 → 최종','final-judge'],
  [24.4,'countercase-juror','handoff','반론 표 → 최종','final-judge'],
  [25.0,'final-judge','start','검토권 범위 안에서만 판단'],
  [26.6,'final-judge','work','표 2개 같은 방향 + 비용 기준 확인'],
  [28.4,'scheduled-urgent','start','예약 관찰: 4% 급변 신호 1건'],
  [29.0,'krx-review-coordinator','handoff','긴급은 별도 독립 위험으로','krx-urgent-risk'],
  [29.6,'krx-urgent-risk','start','시작 기록된 한 종목만 검토'],
  [31.2,'krx-urgent-risk','work','다음 완료 봉까지 유지되는지'],
  [32.4,'final-judge','handoff','모의 비중안 → 로컬 검산','kr:validate'],
  [33.0,'kr:validate','start','한도·시세 30분·현금 20% 검산'],
  [34.2,'kr:validate','work','원장에 첫 검증 결과 보존'],
  [35.0,'scheduled-urgent','end','예약 관찰 종료'],
  [35.6,'krx-urgent-risk','handoff','위험 확인 → 최종','final-judge'],
  [36.8,'krx-urgent-risk','end','긴급 검토 종료'],
  [37.4,'kr:validate','handoff','검산 통과 → 보고 메모','closing-reporter'],
  [38.0,'closing-reporter','start','계좌 정보 없이 근거 요약'],
  [39.4,'closing-reporter','work','실패한 판단·고칠 자료 정리'],
  [41.0,'final-judge','end','판단 종료 · 실제 주문 없음'],
  [41.6,'debate-triage','end',''],[41.8,'krx-debate-pro','end',''],[42.0,'krx-debate-con','end',''],
  [42.4,'evidence-juror','end',''],[42.6,'risk-juror','end',''],[42.8,'countercase-juror','end',''],
  [43.4,'kr:validate','end',''],[44.6,'closing-reporter','end','보고 메모 저장'],
  [45.4,'krx-review-coordinator','end','회차 종료'],
  [46.0,'session','end','세션 종료'],
];
export const DEMO_SECONDS=48;
export function demoEvents(epoch=Date.UTC(2026,11,9,0,30)){
  return plan.map(([s,role,kind,note,target])=>({at:new Date(epoch+Math.round(s*1000)).toISOString(),
    t:s,role,kind,run:'demo',note,...(target?{target}:{})}));
}

// Live snapshots reuse the office allowlist; kr:validate never appears there.
export function agentLiveFrame(raw,receivedAt=Date.now()){
  const snap=readOfficeSnapshot(raw,receivedAt);
  if(!snap)return null;
  const start=snap.events.length?Date.parse(snap.events[0].at):0;
  return {stations:liveStationStatus(snap.events,receivedAt,snap.stale),stale:snap.stale,
    events:snap.events.map(e=>({...e,t:(Date.parse(e.at)-start)/1000,note:''}))};
}
export function liveStationStatus(events,now,stale=false){
  const stations=new Map();
  // Keep a fresh heartbeat in run B from reactivating a stale actor in run A,
  // or a SessionEnd in run A from terminating actors in run B.
  for(const agent of reduceOffice(events,{mode:'live',run:officeAllRuns,now,stale}).agents){
    const mapped=agent.error?'error':({walking:'active',working:'working',talking:'active',stopped:'done',stale:'stale',idle:'waiting'})[agent.status];
    stations.set(agent.role,agent.at?mapped:'idle');
  }
  return stations;
}
export function eventsFromSnapshot(raw){
  return agentLiveFrame(raw)?.events??null;
}

const HANDOFF_SECONDS=2.4;
// Status of every station at playhead `t` (seconds since the first event).
export function stateAt(events,t,liveStations=null){
  const status=new Map(STATIONS.map(s=>[s.id,{status:'idle',since:null,work:0,handoffs:0,note:''}]));
  const flights=[];let last=null,count=0;
  for(const e of events){
    if(e.t>t)break;
    count++;last=e;
    const st=status.get(e.role);if(!st)continue;
    if(e.kind==='handoff'){
      st.handoffs++;
      if(stationById.has(e.target)&&t-e.t<HANDOFF_SECONDS)flights.push({from:e.role,to:e.target,progress:(t-e.t)/HANDOFF_SECONDS,at:e.t});
      if(st.status==='idle'||st.status==='done')st.status='active';
    }else if(e.kind==='start'){st.status='active';st.since=e.t;}
    else if(e.kind==='work'){st.status='working';st.work++;}
    else if(e.kind==='idle'){st.status='waiting';}
    else if(e.kind==='end'){st.status='done';}
    else if(e.kind==='error'){st.status='error';}
    if(e.note)st.note=e.note;
    if(e.role==='session'&&e.kind==='end')for(const v of status.values())if(v.status!=='idle'&&v.status!=='error')v.status='done';
  }
  if(liveStations)for(const [role,value] of liveStations){const cell=status.get(role);if(cell)cell.status=value;}
  const active=[...status.values()].filter(v=>v.status==='active'||v.status==='working').length;
  return {status,flights,last,count,active};
}

export const STATUS_TEXT=Object.freeze({idle:'대기',active:'진행',working:'작업 중',waiting:'입력 대기',done:'완료',error:'오류',stale:'갱신 없음'});

export function formatClock(seconds){
  const s=Math.max(0,Math.floor(seconds));
  return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
}
