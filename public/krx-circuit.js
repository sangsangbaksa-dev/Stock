import {adjacentKrxSessions,isKrxClosingMark,missingCompletedKrxClose,isKrxValuationMark,lastCompletedKrxSession,krxEvidenceSession} from './krx-sessions.js';

// 계좌 단위 '낙폭 차단기'.
// X에서 공유되던 Claude 트레이딩 스킬 묶음의 Drawdown Circuit Breaker 발상을 모의 장부에 맞췄다.
// 평가 기록만 보고 정상 / 쉬어 가기 / 확대 중지 셋 중 하나를 고른다.
// 손실이 커질 때 신규 편입·확대를 멈추고 축소·유지만 검토하게 하는 운용 습관 규칙이다.
// 화면 안내일 뿐 비중 변경을 막거나 만들지 않는다.
//
// 2013~2026 KRX 재현(docs/krx-season-edge.md 3절): 고점 대비 -5%·-10% 아래에 있는 동안 계속 확대를 멈추면
// 시총 상위 50·200 바스켓이 연 0.6~1.0%p 덜 벌었고 최대낙폭은 1~2%p만 줄었다. 새 종목만 막아도 0.5%p 손해였다.
// 하루 -3%나 3거래일 연속 하락 뒤 며칠만 쉬는 것은 수익 차이가 없었다(+0.2%p, 유의하지 않음).
// 그래서 고점 대비 낙폭은 표시만 하고, 짧은 쉬어 가기만 남긴다. 낙폭 기준을 다시 쓰려면 숫자를 넣으면 된다.
export const circuitRules=Object.freeze({
  haltDrawdownPct:null,    // 지속형 확대 중지는 쓰지 않음(검산상 손해)
  cooldownDrawdownPct:null,// 지속형 쉬어 가기도 쓰지 않음
  dayLossPct:3,            // 마지막 거래일 하루 -3% 이하면 쉬어 가기
  losingStreak:3,          // 3거래일 연속 하락이면 쉬어 가기
});
const on=n=>Number.isFinite(n)&&n>0;
// 화면 음수 부호는 −(U+2212). 반올림해서 0이면 부호를 붙이지 않는다.
const pct1=n=>{const t=Math.abs(n).toFixed(1);return (n<0&&t!=='0.0'?'−':'')+t+'%';};

const kstDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const valid=point=>point&&Number.isFinite(Date.parse(point.t))&&Number.isFinite(point.value)&&point.value>0;

export function krxCircuit(history,rules=circuitRules,{initialCapital=null,calendar,startedAt=null}={}) {
  const raw=(Array.isArray(history)?history:[]).filter(valid).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  const kept=raw.filter(p=>isKrxValuationMark(p.t,calendar)),invalidLatest=raw.length>0&&!isKrxValuationMark(raw.at(-1).t,calendar);
  if (kept.length<2) return null;
  // Starting capital establishes the initial peak without inventing a daily return.
  const capitalKnown=on(initialCapital),peakBasis=capitalKnown?'initial-capital-and-marks':'recorded-marks';
  const peakLabel=capitalKnown?'고점 대비':'기록 내 고점 대비';
  let peak=capitalKnown?initialCapital:0, peakAt=null;
  for (const point of kept) if (point.value>=peak) {peak=point.value;peakAt=point.t;}
  const last=kept.at(-1);
  const drawdownPct=(last.value/peak-1)*100;
  // 한국시간 날짜별 마지막 평가액으로 하루 등락과 연속 하락일을 센다. 주말 기록은 건너뛴다.
  const closes=new Map();
  for (const point of kept) {
    const day=kstDay.format(new Date(point.t));
    closes.set(day,point);
  }
  const entries=[...closes.entries()],days=entries.map(([,point])=>point.value),
    lastComplete=isKrxClosingMark(entries.at(-1)[0],last.t,calendar);
  const changes=entries.slice(1).map(([day,point],i)=>adjacentKrxSessions(entries[i][0],day,calendar)&&
    isKrxClosingMark(entries[i][0],entries[i][1].t,calendar)&&(i===entries.length-2||isKrxClosingMark(day,point.t,calendar))?(point.value/days[i]-1)*100:null);
  const lastDayPct=changes.length?changes.at(-1):null;
  let streak=0;
  for (let i=changes.length-1;i>=0&&changes[i]!==null&&changes[i]<0;i--) streak++;
  // 누락된 거래일 이후 확인된 하락만 셉니다. 확정되지 않은 연속 하락은 정상으로도 단정하지 않아요.
  // The first observed valuation can be later than the actual replay
  // start. Only an intervening expected closing session proves a leading
  // omission (a weekend/holiday or start after a close is not a missing day).
  const start=Date.parse(startedAt),firstDay=entries[0][0];
  const prior=Number.isFinite(start)&&lastCompletedKrxSession(Date.parse(firstDay+'T00:00:00+09:00')-1,calendar);
  const leading=!!prior&&start<(krxEvidenceSession(prior,calendar)?.close??-Infinity)&&streak===changes.length;
  const gap=changes[changes.length-1-streak]===null||leading;
  const incomplete=days.length<2||gap&&streak<rules.losingStreak;

  const reasons=[];
  let state='normal';
  if (on(rules.haltDrawdownPct)&&drawdownPct<=-rules.haltDrawdownPct) {
    state='halt';
    reasons.push(`${peakLabel} ${pct1(drawdownPct)}로 −${rules.haltDrawdownPct}% 선을 넘었어요`);
  } else {
    if (on(rules.cooldownDrawdownPct)&&drawdownPct<=-rules.cooldownDrawdownPct) reasons.push(`${peakLabel} ${pct1(drawdownPct)}`);
    if (lastDayPct!==null&&lastDayPct<=-rules.dayLossPct) reasons.push(`마지막 거래일${lastComplete?'':' 장중'} ${pct1(lastDayPct)}`);
    if (streak>=rules.losingStreak) reasons.push(`${streak}거래일 연속 하락${lastComplete?'':' (현재 장중 포함)'}`);
    if (reasons.length) state='cooldown';
    else if(incomplete)state='unknown';
  }
  const headline=state==='halt'?'확대 중지':state==='cooldown'?'쉬어 가기':state==='unknown'?'기록 부족':'정상';
  const detail=state==='halt'?reasons[0]+'. 회복 전까지 새 편입·확대는 하지 않고 축소·유지만 검토해요.':
    state==='cooldown'?reasons.join(' · ')+'. 다음 거래일까지 확대는 미루고 기존 보유 점검이 먼저예요.':
    state==='unknown'?`${peakLabel} ${pct1(drawdownPct)} · ${leading?'초기 거래일 마감 평가 누락':'직전 거래일 마감 평가 기록 부족'}으로 하루 등락 또는 연속 하락 미확인.`:
    `${peakLabel} ${pct1(drawdownPct)} · 연속 하락 ${streak}일${lastComplete?'':' (현재 장중 포함)'}. 낙폭만으로는 멈추지 않고 평소 규칙대로 검토해요.`;
  // 쉬어 가기가 풀리는 다음 거래일 평가액. 위 두 기준을 그대로 뒤집어 구한다.
  // atLeast: 이 값 이상이면 연속 하락이 끊긴다. above: 이 값보다 높으면 하루 손실 선에 닿지 않는다.
  const base=days.at(-1);
  const release=state!=='cooldown'||!lastComplete||on(rules.cooldownDrawdownPct)||gap&&streak<rules.losingStreak?null:
    streak+1>=rules.losingStreak?{atLeast:base}:{above:base*(1-rules.dayLossPct/100)};
  const result={state,headline,detail,drawdownPct,lastDayPct,streak,peakAt,peakBasis,at:last.t,release,
    toHalt:!on(rules.haltDrawdownPct)?null:drawdownPct>-rules.haltDrawdownPct?drawdownPct+rules.haltDrawdownPct:0};
  if(!invalidLatest)return result;
  return {...result,freshnessMissing:true,release:null,detail:'최신 평가 시각이 확인된 한국 정규장 범위와 맞지 않습니다. 이전 유효 평가만 참고하세요.',
    ...(state==='halt'||state==='cooldown'?{}:{state:'unknown',headline:'최근 평가 미확인'})};
}

// A historical cooldown remains evidence of a past warning. Current all-clear
// and computed release levels require the most recent completed closing mark.
export function circuitAt(circuit,now=Date.now(),calendar){
  if(!circuit||circuit.freshnessMissing||!missingCompletedKrxClose(circuit.at,now,calendar))return circuit;
  if(circuit.state==='normal')return {...circuit,freshnessMissing:true,state:'unknown',headline:'최근 평가 미확인',detail:'마지막 완료 거래일 또는 마감 평가가 누락되어 현재 계좌 위험을 확인할 수 없습니다.',release:null};
  return {...circuit,freshnessMissing:true,detail:(circuit.detail||'')+' · 최근 마감 평가가 미확인된 이전 기록입니다.',release:null};
}
