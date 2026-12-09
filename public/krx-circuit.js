// 계좌 단위 '낙폭 차단기'.
// X에서 공유되던 Claude 트레이딩 스킬 묶음의 Drawdown Circuit Breaker 발상을 모의 장부에 맞췄다.
// 평가 기록만 보고 정상 / 쉬어 가기 / 확대 중지 셋 중 하나를 고른다.
// 손실이 커질 때 신규 편입·확대를 멈추고 축소·유지만 검토하게 하는 운용 습관 규칙이다.
// 기준 숫자는 수익을 검증한 값이 아니고, 화면 안내일 뿐 비중 변경을 막거나 만들지 않는다.

export const circuitRules=Object.freeze({
  haltDrawdownPct:10,      // 고점 대비 -10% 이하면 확대 중지
  cooldownDrawdownPct:5,   // 고점 대비 -5% 이하면 쉬어 가기
  dayLossPct:3,            // 마지막 거래일 하루 -3% 이하면 쉬어 가기
  losingStreak:3,          // 3거래일 연속 하락이면 쉬어 가기
});

const kstDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const valid=point=>point&&Number.isFinite(Date.parse(point.t))&&Number.isFinite(point.value)&&point.value>0;

export function krxCircuit(history,rules=circuitRules) {
  const kept=(Array.isArray(history)?history:[]).filter(valid).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  if (kept.length<2) return null;
  let peak=0, peakAt=null;
  for (const point of kept) if (point.value>=peak) {peak=point.value;peakAt=point.t;}
  const last=kept.at(-1);
  const drawdownPct=(last.value/peak-1)*100;
  // 한국시간 날짜별 마지막 평가액으로 하루 등락과 연속 하락일을 센다. 주말 기록은 건너뛴다.
  const closes=new Map();
  for (const point of kept) {
    const day=kstDay.format(new Date(point.t));
    const weekday=new Date(day+'T00:00:00Z').getUTCDay();
    if (weekday===0||weekday===6) continue;
    closes.set(day,point.value);
  }
  const days=[...closes.values()];
  const changes=days.slice(1).map((v,i)=>(v/days[i]-1)*100);
  const lastDayPct=changes.length?changes.at(-1):null;
  let streak=0;
  for (let i=changes.length-1;i>=0&&changes[i]<0;i--) streak++;

  const reasons=[];
  let state='normal';
  if (drawdownPct<=-rules.haltDrawdownPct) {
    state='halt';
    reasons.push(`고점 대비 ${drawdownPct.toFixed(1)}%로 -${rules.haltDrawdownPct}% 선을 넘었어요`);
  } else {
    if (drawdownPct<=-rules.cooldownDrawdownPct) reasons.push(`고점 대비 ${drawdownPct.toFixed(1)}%`);
    if (lastDayPct!==null&&lastDayPct<=-rules.dayLossPct) reasons.push(`마지막 거래일 ${lastDayPct.toFixed(1)}%`);
    if (streak>=rules.losingStreak) reasons.push(`${streak}거래일 연속 하락`);
    if (reasons.length) state='cooldown';
  }
  const headline=state==='halt'?'확대 중지':state==='cooldown'?'쉬어 가기':'정상';
  const detail=state==='halt'?reasons[0]+'. 회복 전까지 새 편입·확대는 하지 않고 축소·유지만 검토해요.':
    state==='cooldown'?reasons.join(' · ')+'. 다음 거래일까지 확대는 미루고 기존 보유 점검이 먼저예요.':
    `고점 대비 ${drawdownPct.toFixed(1)}% · 연속 하락 ${streak}일. 평소 규칙대로 검토해요.`;
  return {state,headline,detail,drawdownPct,lastDayPct,streak,peakAt,at:last.t,
    toHalt:drawdownPct>-rules.haltDrawdownPct?drawdownPct+rules.haltDrawdownPct:0};
}
