// 밤새 돌리는 가설 판정실. 미리 정한 변형 목록을 같은 라운드에 차례로 넣고
// 한 라운드라도 떨어지면 폐기한다. 살아남아도 매매 승인이 아니라 다음 모의 회차에서 볼 후보다.
// 착안: X에 공유된 Scout/Judge/Risk 봇 "엣지 랩" 예시(비용·슬리피지·처음 보는 폭락 주간·거래 횟수 상한·아침 폐기 보고서).
import {collectFlowEvents,flowInputProvenance,flowCalendarNotice,summarizeFlowWindows,flowQuartileReason,flowSignalReason,flowVolumeReason} from './krx-flow-events.js';
import {normalInv,studentTInv,centered,centeredSd} from './krx-quant-stats.js';

const TYPES=['institution','foreign','retail'];
const finite=value=>typeof value==='number'&&Number.isFinite(value);

function mean(values){if(!values.length)return null;const m=centered(values).average;return finite(m)?m:null;}
// 같은 날 들어간 사건들은 그날 시장 충격을 함께 맞는다. 사건 수만큼 독립이라고 보면 t값이 부풀어서,
// 사건일을 한 묶음으로 본 분산과 보통의 분산 중 큰 쪽을 쓴다. 하루 한 건이면 보통의 t와 같다.
export function clusteredT(events) {
  const n=events.length,byDay=new Map();
  if (!n) return {t:null,days:0};
  const sample=centered(events.map(e=>e.netBps)),m=sample.average,s=centeredSd(sample);
  for(let i=0;i<n;i++){
    const e=events[i],gap=sample.deviations[i];
    byDay.set(e.index,(byDay.get(e.index)??0)+gap);
  }
  const days=byDay.size;
  if(days<2||!finite(m)||!finite(s)||s<=0)return {t:null,days};
  const grouped=[...byDay.values()].reduce((sum,x)=>sum+x**2,0)*days/(days-1)/n**2;
  const variance=Math.max(s*s/n,grouped);
  const t=finite(variance)&&variance>0?m/Math.sqrt(variance):null;
  return {t:finite(t)?t:null,days};

}
const r2=x=>x===null?null:Math.round(x*100)/100;
// 화면과 보고서에 쓰는 숫자. 음수는 − 기호로 적는다.
const show=x=>x===null||x===undefined?'—':String(r2(x)).replace('-','−');

// 평가 구간에서 시장 지수가 crashBps 이하로 떨어진 5거래일 구간. 탐색 구간에서 보지 못한 충격을 별도로 본다.
function crashSessions(sessions,holdoutStart,crashBps) {
  const marks=new Set();
  for (let i=5;i<sessions.length;i+=1) {
    if (sessions[i].date<holdoutStart) continue;
    if ((sessions[i].marketClose/sessions[i-5].marketClose-1)*10000<=crashBps) for (let k=i-4;k<=i;k+=1) if (sessions[k].date>=holdoutStart) marks.add(k);
  }
  return marks;
}

export function defaultVariants() {
  const out=[];
  for (const volumeRatio of [3,5,8]) for (const horizon of [5,20,50]) for (const type of TYPES) out.push({volumeRatio,horizon,type});
  return out;
}

export function runEdgeLab(input,options={}) {
  if (!input||typeof input!=='object'||Array.isArray(input)) throw Error('엣지 랩 입력은 거래일(sessions)이 담긴 JSON 객체여야 합니다.');
  const variants=input.variants??defaultVariants();
  if (!Array.isArray(variants)||!variants.length||variants.length>200) throw Error('variants는 1~200개여야 합니다.');
  for (const v of variants) {
    if (!finite(v?.volumeRatio)||v.volumeRatio<1.5||!Number.isInteger(v.horizon)||v.horizon<1||v.horizon>120||!TYPES.includes(v.type))
      throw Error('각 변형은 volumeRatio(≥1.5), horizon(1~120), type(institution|foreign|retail)이 필요합니다.');
  }
  const rules={
    minEvents:input.minEvents??30,
    costStress:input.costStress??2,
    trimTop:input.trimTop??0.1,
    crashBps:input.crashBps??-500,
    crashFloorBps:input.crashFloorBps??-1000,
    maxEventsPerMonth:input.maxEventsPerMonth??120,
    familyAlpha:input.familyAlpha??0.05,
  };
  if(!Number.isSafeInteger(rules.minEvents)||rules.minEvents<1||
     !finite(rules.costStress)||rules.costStress<1||rules.costStress>10||
     !finite(rules.trimTop)||rules.trimTop<0||rules.trimTop>=1||
     !finite(rules.crashBps)||rules.crashBps < -10000||rules.crashBps>=0||
     !finite(rules.crashFloorBps)||
     !Number.isSafeInteger(rules.maxEventsPerMonth)||rules.maxEventsPerMonth<1||
     !finite(rules.familyAlpha)||rules.familyAlpha<=0||rules.familyAlpha>=1)throw Error('가설 판정 기준(표본 수, 비용, 폭락, 유의수준)을 확인하세요.');
  const passLevel=1-rules.familyAlpha/(2*variants.length);
  if(!(passLevel<1&&passLevel>0.5))throw Error('가설 판정 유의수준을 확인하세요.');
  // 표본이 아주 많을 때의 문턱. 실제 판정은 변형마다 겹치지 않는 평가 기간 수에 맞춰 더 높인 문턱(hurdleT)을 쓴다.
  const tHurdle=normalInv(passLevel);
  const cache=new Map();
  const load=(v,mult)=>{
    const key=`${v.volumeRatio}:${v.horizon}:${mult}`;
    if (!cache.has(key)) cache.set(key,collectFlowEvents(input,{volumeRatio:v.volumeRatio,horizon:v.horizon,costMultiplier:mult}));
    return cache.get(key);
  };
  const {calendarBasis}=load(variants[0],1); // 거래일·지수·비용 형식을 먼저 확인한다.
  const crash=crashSessions(input.sessions,input.holdoutStart,rules.crashBps);
  const holdoutDays=input.sessions.filter(s=>s.date>=input.holdoutStart).length;
  const months=Math.max(1,holdoutDays/21);
  const results=variants.map(v=>{
    const id=`${v.type}·${v.volumeRatio}배·${v.horizon}일`;
    const pick=(set,period)=>set.events.filter(e=>e.type===v.type&&e.quartile===4&&e.period===period);
    const base=load(v,1);
    const disc=pick(base,'discovery'),hold=pick(base,'holdout');
    const net=hold.map(e=>e.netBps);
    // Turnover cap is a hard maximum in each entry-date calendar month,
    // not a normalized average diluted by quiet months. These are scored
    // synthetic event entries; pending outcomes retain separate coverage.
    const monthCounts=new Map();
    for(const e of hold){const month=input.sessions[e.index+1].date.slice(0,7);monthCounts.set(month,(monthCounts.get(month)||0)+1);}
    const monthly=[...monthCounts.entries()].sort(([a],[b])=>a.localeCompare(b));
    const peak=monthly.reduce((best,row)=>!best||row[1]>best[1]?row:best,null);
    const perMonth=hold.length/months,turnover={maxMonth:peak?.[0]??null,maxMonthEvents:peak?.[1]??0,
      monthEventCounts:Object.fromEntries(monthly),averageEventsPer21Sessions:r2(perMonth),eventsPerMonth:r2(perMonth)};
    const d=summarizeFlowWindows(disc,v.horizon),o=summarizeFlowWindows(hold,v.horizon);
    const t=o.tStat,days=new Set(hold.map(e=>e.index)).size;
    const hurdleT=o.windows>1?studentTInv(passLevel,o.windows-1):null;
    const coverage={discovery:base.outcomeCoverage.discovery[v.type].Q4,holdout:base.outcomeCoverage.holdout[v.type].Q4};
    const stats={...turnover,coverage,signalCoverage:base.signalCoverage,volumeCoverage:base.volumeCoverage,quartileStatus:base.quartileStatus[v.type],unclassified:{discovery:base.unclassified.discovery[v.type],holdout:base.unclassified.holdout[v.type]},discoveryN:disc.length,holdoutN:hold.length,holdoutDays:days,discoveryWindows:d.windows,holdoutWindows:o.windows,holdoutWindowMeanBps:r2(o.windowMeanBps),holdoutMeanBps:r2(mean(net)),holdoutT:r2(t),hurdleT:r2(hurdleT)};
    const kill=(round,reason,extra={})=>({id,...v,state:'killed',round,reason,...stats,crashStatus:'not-reached',...extra});
    if(base.volumeCoverage.discovery||base.volumeCoverage.holdout)return kill(0,flowVolumeReason(base.volumeCoverage));
    if(base.signalCoverage.discovery||base.signalCoverage.holdout)return kill(0,flowSignalReason(base.signalCoverage));
    if(base.quartileStatus[v.type]!=='ready')return kill(0,flowQuartileReason(base.quartileStatus[v.type]));
    // 0. Hold the verdict if any elapsed required outcomes are missing.
    if(coverage.discovery.missing||coverage.holdout.missing)return kill(0,`종료 사건 결과 누락 ${coverage.discovery.missing+coverage.holdout.missing}건 (탐색 ${coverage.discovery.missing}, 평가 ${coverage.holdout.missing}); 관측된 성과만으로 통과시키지 않습니다.`);
    if (disc.length<rules.minEvents||hold.length<rules.minEvents) return kill(0,`상위 사분위 표본 부족(탐색 ${disc.length}, 평가 ${hold.length}, 최소 ${rules.minEvents})`);
    const minWindows=Math.max(2,rules.minEvents);
    if(d.windows<minWindows||o.windows<minWindows)return kill(0,`겹치지 않는 평가 기간 부족(탐색 ${d.windows}개, 평가 ${o.windows}개, 각 ${minWindows}개 이상)`);
    // 1. 탐색 구간에서 이미 비용을 못 넘으면 평가 구간을 볼 이유가 없다.
    if (!(d.meanBps>0&&d.windowMeanBps>0)) return kill(1,'탐색 구간에서 비용 차감 후 평균이 0 이하');
    // 2. 처음 보는 평가 구간, 다중검정 문턱
    if (!(o.meanBps>0&&o.windowMeanBps>0)||t===null||hurdleT===null||!(t>=hurdleT)) return kill(2,`평가 구간 t ${show(t)}, 문턱 ${show(hurdleT)} 미달(변형 ${variants.length}개, 겹치지 않는 평가 기간 ${o.windows}개 기준)`);
    // 3. 비용 2배
    const stressSet=load(v,rules.costStress),stressQ=stressSet.outcomeCoverage.holdout[v.type].Q4;
    if(stressQ.missing||stressQ.scored!==coverage.holdout.scored)return kill(3,'비용 스트레스 결과가 같은 종료 사건 전체와 일치하지 않습니다.');
    const stressEvents=pick(stressSet,'holdout'),stressed=stressEvents.map(e=>e.netBps);
    if (!(mean(stressed)>0&&summarizeFlowWindows(stressEvents,v.horizon).windowMeanBps>0)) return kill(3,`비용 ${rules.costStress}배에서 평균 ${show(mean(stressed))}bp`);
    // 4. 상위 몇 건에 기대는지
    const sorted=[...net].sort((a,b)=>b-a);
    const trimmed=sorted.slice(Math.ceil(sorted.length*rules.trimTop));
    if (!(mean(trimmed)>0)) return kill(4,`상위 ${rules.trimTop*100}% 사건을 빼면 평균 ${show(mean(trimmed))}bp`);
    // 5. 평가 구간의 폭락 주간
    const hit=hold.filter(e=>{for (let k=e.index+1;k<=e.exitIndex;k+=1) if (crash.has(k)) return true;return false;}).map(e=>e.netBps);
    const crashStatus=!hit.length?'unobserved':mean(hit)<rules.crashFloorBps?'failed':'passed';
    const crashEvidence={crashStatus,crashReason:!hit.length?(crash.size?'no-overlap':'no-crash-in-holdout'):null,crashOverlapN:hit.length,crashOverlapMeanBps:r2(mean(hit))};
    if(crashStatus==='failed')return kill(5,`폭락 주간과 겹친 ${hit.length}건 평균 ${show(mean(hit))}bp`,crashEvidence);
    // 6. 회전율 상한
    if(turnover.maxMonthEvents>rules.maxEventsPerMonth)return kill(6,`${turnover.maxMonth} 모의 진입 ${turnover.maxMonthEvents}건으로 월 상한 ${rules.maxEventsPerMonth}건 초과`,crashEvidence);
    return {id,...v,state:'survived',round:6,reason:(crashStatus==='passed'?'폭락 포함 관측 관문 통과':'확인 가능한 관문 통과 · 폭락 미검증')+'. 매매 승인 아님, 다음 모의 회차에서 별도 확인',
      ...stats,stressedMeanBps:r2(mean(stressed)),trimmedMeanBps:r2(mean(trimmed)),...crashEvidence};
  });
  const now=options.now??new Date();
  const survived=results.filter(r=>r.state==='survived');
  const fullyTested=survived.filter(r=>r.crashStatus==='passed').length,conditional=survived.length-fullyTested;
  const crashCoverage=Object.fromEntries(['passed','failed','unobserved','not-reached'].map(status=>[status,results.filter(r=>r.crashStatus===status).length]));
  const killedByRound={};
  for (const r of results) if (r.state==='killed') killedByRound[r.round]=(killedByRound[r.round]||0)+1;
  return {
    lab:'krx-edge-lab',generatedAt:now.toISOString(),
    ...flowInputProvenance(input),calendarBasis,calendarNotice:flowCalendarNotice(calendarBasis),
    // 아침 9시 전에는 UTC 날짜가 하루 전이라 보고서 날짜는 한국시간으로 적는다.
    reportDay:new Date(now.getTime()+9*3600e3).toISOString().slice(0,10),holdoutStart:input.holdoutStart,holdoutEnd:input.sessions.at(-1).date,holdoutSessions:holdoutDays,
    variantsTested:results.length,survived:survived.length,fullyTested,conditional,crashCoverage,killedByRound,tHurdle:r2(tHurdle),rules,
    crashSessionsInHoldout:crash.size,results,
    caveats:[
      '변형 목록과 판정 기준은 결과를 보기 전에 고정해야 합니다. 결과를 보고 고친 뒤 다시 돌린 회차는 탐색용입니다.',
      '거래량 급증 자격을 검증하지 못한 잠재 사건은 판정에서 탈락시킵니다.',
      '종료된 상위 사분위 사건의 결과가 누락되면 통과시키지 않습니다. 미종료 사건은 별도로 대기합니다.',
      '같은 날 및 보유 기간이 연결되어 겹치는 사건은 하나의 기간으로 묶습니다. 서로 다른 기간도 독립임을 입증한 것은 아닙니다.',
      '거래정지·기업행사 표시가 없는 구형 입력은 시세만으로 계산한 자료이며, 실제 거래 가능성을 확인한 것은 아닙니다.',
      '평가 구간 폭락이나 실제 겹침 사건이 없으면 폭락 위험은 미검증입니다. 나머지 관문을 통과한 후보라도 조건부 생존으로 따로 표시합니다.',
      '살아남은 변형도 실전 신호가 아닙니다. 기존 검토권·비용 기준·배심 규칙을 그대로 거칩니다.',
    ],
  };
}

const ROUND_NAMES={0:'표본',1:'탐색 구간 비용',2:'평가 구간·다중검정',3:'비용 스트레스',4:'상위 사건 의존',5:'폭락 주간',6:'회전율'};

export function crashEvidenceLabel(r){
  if(r.crashStatus==='unobserved'||r.crashOverlapN===0)return r.crashReason==='no-crash-in-holdout'?'미검증 · 평가 구간 폭락 없음':'미검증 · 폭락 겹침 사건 없음';
  if(r.crashStatus==='not-reached')return '해당 관문 미도달';
  return `${r.crashStatus==='failed'?'탈락':'관측 통과'} · ${r.crashOverlapN}건 · ${show(r.crashOverlapMeanBps)}bp`;
}
export function edgeLabReport(lab) {
  const provenance=flowInputProvenance({inputKind:lab.inputKind,source:lab.inputSource});
  const plain=provenance.inputSource.replace(/[\\`*_[\]{}()#<>!|]/g,'\\$&');
  const lines=[`# 아침 폐기 보고서 (${lab.reportDay})`,'',
    `**입력 자료:** ${provenance.provenanceNotice}`,
    `**거래일 범위:** ${flowCalendarNotice(lab.calendarBasis)}`,
    ...(plain?[`입력자가 표시한 출처(미검증): ${plain}`]:[]),'',
    `변형 ${lab.variantsTested}개 중 ${lab.survived}개 생존(폭락 관측 통과 ${lab.fullyTested??0}개, 폭락 미검증 조건부 ${lab.conditional??lab.survived}개). 평가 ${lab.holdoutStart}~${lab.holdoutEnd}(${lab.holdoutSessions}${lab.calendarBasis==='input-sequence'||!lab.calendarBasis?'개 입력 행':'거래일'}), 비용 차감·배당 제외, 다중검정 t 문턱 ${lab.tHurdle}(겹치지 않는 평가 기간이 적으면 더 높음), 평가 구간 폭락 ${lab.crashSessionsInHoldout}개 행. 비용 스트레스 ${lab.rules.costStress}배, 상위 ${r2(lab.rules.trimTop*100)}% 제외, 평가된 사건의 모의 진입월별 최대 ${lab.rules.maxEventsPerMonth}건.`,''];
  const dropped=Object.entries(lab.killedByRound).map(([k,n])=>`${ROUND_NAMES[k]} ${n}`).join(', ');
  if (dropped) lines.push(`폐기 라운드: ${dropped}`,'');
  lines.push('## 생존');
  const alive=lab.results.filter(r=>r.state==='survived');
  if (!alive.length) lines.push('- 없음. 이 판정에서 추가 모의 검증을 통과한 후보가 없습니다.');
  for (const r of alive) lines.push(`- ${r.id}: 평가 ${r.holdoutN}건(사건일 ${r.holdoutDays}일, 겹치지 않는 기간 ${r.holdoutWindows}개) 사건 평균 ${show(r.holdoutMeanBps)}bp, 기간 평균 ${show(r.holdoutWindowMeanBps)}bp (t ${show(r.holdoutT)}, 문턱 ${show(r.hurdleT)}), 비용 ${lab.rules.costStress}배 ${show(r.stressedMeanBps)}bp, 평가 대기 ${r.coverage?.holdout.pending??0}건, 폭락: ${crashEvidenceLabel(r)}, 진입월 최대 ${r.maxMonthEvents}건(${r.maxMonth??'없음'}), 21거래일 환산 평균 ${show(r.averageEventsPer21Sessions)}건`);
  lines.push('','## 폐기');
  for (const r of lab.results.filter(x=>x.state==='killed')) lines.push(`- ${r.id}: ${ROUND_NAMES[r.round]}에서 탈락. ${r.reason}`);
  lines.push('','거래정지·기업행사 표시가 없는 구형 입력은 실제 거래 가능성을 확인한 것이 아닙니다.','살아남은 변형도 매매 승인이 아닙니다. 다음 모의 회차에서 따로 확인합니다.');
  return lines.join('\n');
}
