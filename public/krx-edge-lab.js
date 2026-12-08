// 밤새 돌리는 가설 판정실. 미리 정한 변형 목록을 같은 라운드에 차례로 넣고
// 한 라운드라도 떨어지면 폐기한다. 살아남아도 매매 승인이 아니라 다음 모의 회차에서 볼 후보다.
// 착안: X에 공유된 Scout/Judge/Risk 봇 "엣지 랩" 예시(비용·슬리피지·처음 보는 폭락 주간·거래 횟수 상한·아침 폐기 보고서).
import {collectFlowEvents} from './krx-flow-events.js';

const TYPES=['institution','foreign','retail'];
const finite=value=>typeof value==='number'&&Number.isFinite(value);

// 표준정규 역누적분포(Acklam 근사). 다중검정 문턱 계산용.
function normalQuantile(p) {
  const a=[-39.69683028665376,220.9460984245205,-275.9285104469687,138.357751867269,-30.66479806614716,2.506628277459239];
  const b=[-54.47609879822406,161.5858368580409,-155.6989798598866,66.80131188771972,-13.28068155288572];
  const c=[-0.007784894002430293,-0.3223964580411365,-2.400758277161838,-2.549732539343734,4.374664141464968,2.938163982698783];
  const d=[0.007784695709041462,0.3224671290700398,2.445134137142996,3.754408661907416];
  const lo=0.02425;
  if (p<lo) {const q=Math.sqrt(-2*Math.log(p));return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  if (p>1-lo) return -normalQuantile(1-p);
  const q=p-0.5,r=q*q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

function mean(values) {return values.length?values.reduce((x,y)=>x+y,0)/values.length:null;}
function tStat(values) {
  const n=values.length;
  if (n<2) return null;
  const m=mean(values),v=values.reduce((x,y)=>x+(y-m)**2,0)/(n-1);
  return v>0?m/Math.sqrt(v/n):null;
}
const r2=x=>x===null?null:Math.round(x*100)/100;

// 평가 구간에서 시장 지수가 crashBps 이하로 떨어진 5거래일 구간. 탐색 구간에서 보지 못한 충격을 별도로 본다.
function crashSessions(sessions,holdoutStart,crashBps) {
  const marks=new Set();
  for (let i=5;i<sessions.length;i+=1) {
    if (sessions[i].date<holdoutStart) continue;
    if ((sessions[i].marketClose/sessions[i-5].marketClose-1)*10000<=crashBps) for (let k=i-4;k<=i;k+=1) marks.add(k);
  }
  return marks;
}

export function defaultVariants() {
  const out=[];
  for (const volumeRatio of [3,5,8]) for (const horizon of [5,20,50]) for (const type of TYPES) out.push({volumeRatio,horizon,type});
  return out;
}

export function runEdgeLab(input,options={}) {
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
  const tHurdle=normalQuantile(1-rules.familyAlpha/(2*variants.length));
  const crash=crashSessions(input.sessions,input.holdoutStart,rules.crashBps);
  const holdoutDays=input.sessions.filter(s=>s.date>=input.holdoutStart).length;
  const months=Math.max(1,holdoutDays/21);
  const cache=new Map();
  const load=(v,mult)=>{
    const key=`${v.volumeRatio}:${v.horizon}:${mult}`;
    if (!cache.has(key)) cache.set(key,collectFlowEvents(input,{volumeRatio:v.volumeRatio,horizon:v.horizon,costMultiplier:mult}));
    return cache.get(key);
  };
  const results=variants.map(v=>{
    const id=`${v.type}·${v.volumeRatio}배·${v.horizon}일`;
    const pick=(set,period)=>set.events.filter(e=>e.type===v.type&&e.quartile===4&&e.period===period);
    const base=load(v,1);
    const disc=pick(base,'discovery'),hold=pick(base,'holdout');
    const net=hold.map(e=>e.netBps);
    const stats={discoveryN:disc.length,holdoutN:hold.length,holdoutMeanBps:r2(mean(net)),holdoutT:r2(tStat(net))};
    const kill=(round,reason,extra={})=>({id,...v,state:'killed',round,reason,...stats,...extra});
    // 0. 표본
    if (disc.length<rules.minEvents||hold.length<rules.minEvents) return kill(0,`상위 사분위 표본 부족(탐색 ${disc.length}, 평가 ${hold.length}, 최소 ${rules.minEvents})`);
    // 1. 탐색 구간에서 이미 비용을 못 넘으면 평가 구간을 볼 이유가 없다.
    if (!(mean(disc.map(e=>e.netBps))>0)) return kill(1,'탐색 구간에서 비용 차감 후 평균이 0 이하');
    // 2. 처음 보는 평가 구간, 다중검정 문턱
    if (!(mean(net)>0)||!(tStat(net)>=tHurdle)) return kill(2,`평가 구간 t=${r2(tStat(net))}, 변형 ${variants.length}개 기준 문턱 ${r2(tHurdle)} 미달`);
    // 3. 비용 2배
    const stressed=pick(load(v,rules.costStress),'holdout').map(e=>e.netBps);
    if (!(mean(stressed)>0)) return kill(3,`비용 ${rules.costStress}배에서 평균 ${r2(mean(stressed))}bp`);
    // 4. 상위 몇 건에 기대는지
    const sorted=[...net].sort((a,b)=>b-a);
    const trimmed=sorted.slice(Math.ceil(sorted.length*rules.trimTop));
    if (!(mean(trimmed)>0)) return kill(4,`상위 ${rules.trimTop*100}% 사건을 빼면 평균 ${r2(mean(trimmed))}bp`);
    // 5. 평가 구간의 폭락 주간
    const hit=hold.filter(e=>{for (let k=e.index+1;k<=e.exitIndex;k+=1) if (crash.has(k)) return true;return false;}).map(e=>e.netBps);
    if (hit.length&&mean(hit)<rules.crashFloorBps) return kill(5,`폭락 주간과 겹친 ${hit.length}건 평균 ${r2(mean(hit))}bp`);
    // 6. 회전율 상한
    const perMonth=hold.length/months;
    if (perMonth>rules.maxEventsPerMonth) return kill(6,`월 ${r2(perMonth)}건으로 상한 ${rules.maxEventsPerMonth}건 초과`);
    return {id,...v,state:'survived',round:6,reason:'모든 라운드 통과. 매매 승인 아님, 다음 모의 회차에서 별도 확인',
      ...stats,stressedMeanBps:r2(mean(stressed)),trimmedMeanBps:r2(mean(trimmed)),crashOverlapN:hit.length,
      crashOverlapMeanBps:r2(mean(hit)),eventsPerMonth:r2(perMonth)};
  });
  const survived=results.filter(r=>r.state==='survived');
  const killedByRound={};
  for (const r of results) if (r.state==='killed') killedByRound[r.round]=(killedByRound[r.round]||0)+1;
  return {
    lab:'krx-edge-lab',generatedAt:(options.now??new Date()).toISOString(),holdoutStart:input.holdoutStart,
    variantsTested:results.length,survived:survived.length,killedByRound,tHurdle:r2(tHurdle),rules,
    crashSessionsInHoldout:crash.size,results,
    caveats:[
      '변형 목록과 판정 기준은 결과를 보기 전에 고정해야 합니다. 결과를 보고 고친 뒤 다시 돌린 회차는 탐색용입니다.',
      '살아남은 변형도 실전 신호가 아닙니다. 기존 검토권·비용 기준·배심 규칙을 그대로 거칩니다.',
    ],
  };
}

const ROUND_NAMES={0:'표본',1:'탐색 구간 비용',2:'평가 구간·다중검정',3:'비용 2배',4:'상위 사건 의존',5:'폭락 주간',6:'회전율'};

export function edgeLabReport(lab) {
  const lines=[`# 아침 폐기 보고서 (${lab.generatedAt.slice(0,10)})`,'',
    `변형 ${lab.variantsTested}개 중 ${lab.survived}개 생존. 평가 시작일 ${lab.holdoutStart}, 다중검정 t 문턱 ${lab.tHurdle}, 평가 구간 폭락 거래일 ${lab.crashSessionsInHoldout}일.`,''];
  const dropped=Object.entries(lab.killedByRound).map(([k,n])=>`${ROUND_NAMES[k]} ${n}`).join(', ');
  if (dropped) lines.push(`폐기 라운드: ${dropped}`,'');
  lines.push('## 생존');
  const alive=lab.results.filter(r=>r.state==='survived');
  if (!alive.length) lines.push('- 없음. 오늘은 기존 보유 유지가 기본입니다.');
  for (const r of alive) lines.push(`- ${r.id}: 평가 ${r.holdoutN}건 평균 ${r.holdoutMeanBps}bp (t ${r.holdoutT}), 비용 2배 ${r.stressedMeanBps}bp, 폭락 겹침 ${r.crashOverlapN}건`);
  lines.push('','## 폐기');
  for (const r of lab.results.filter(x=>x.state==='killed')) lines.push(`- ${r.id}: ${ROUND_NAMES[r.round]}에서 탈락. ${r.reason}`);
  lines.push('','살아남은 변형도 매매 승인이 아닙니다. 다음 모의 회차에서 따로 확인합니다.');
  return lines.join('\n');
}
