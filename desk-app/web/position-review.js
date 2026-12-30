// 화면용 참고 신호다. 주문 엔진으로 전송하지 않는다.
export function positionReview(q,h,day){
  const wait='분석 대기 · 시세 확인 필요';
  if(!q?.at||!day||!Number.isFinite(h.pnlKrw)||new Date(Date.parse(q.at)+32400000).toJSON()?.slice(0,10)!==day)return wait;
  const bars=(q.bars||[]).filter(b=>b.date<day).slice(-21);
  if(bars.length<21||bars.some((b,i)=>!(Number.isFinite(b.close)&&b.close>0)||
    !Number.isFinite(Date.parse(b.date))||i&&bars[i-1].date>=b.date)||
    Date.parse(day)-Date.parse(bars.at(-1).date)>7*86400000)return '분석 대기 · 완료 일봉 부족';
  const last=bars.at(-1).close;
  const five=last/bars[15].close-1,twenty=last/bars[0].close-1;
  const returns=bars.slice(1).map((b,i)=>b.close/bars[i].close-1);
  const vol=a=>Math.sqrt(a.reduce((s,x)=>s+x*x,0)/a.length);
  const shock=vol(returns.slice(-5))>Math.max(0.03,1.5*vol(returns.slice(0,15)));
  const light=bars.every(b=>Number.isFinite(b.volume)&&b.volume>=0)&&
    bars.slice(-5).reduce((s,b)=>s+b.volume,0)*3<bars.slice(0,15).reduce((s,b)=>s+b.volume,0)*0.7;
  if(five<0&&twenty<0)return (h.pnlKrw<0?'손절 검토':h.pnlKrw>0?'익절 검토':'추세 주의')+' · 5일·20일 하락';
  if(h.pnlKrw>0&&five<0&&twenty>0&&(light||shock))
    return '익절 검토 · 5일 하락과 '+(shock?'변동 확대':'거래량 감소');
  if(shock)return '위험 점검 · 변동 확대';
  if(five>0&&twenty>0)return '보유 근거 · 5일·20일 상승';
  return '관찰 · 추세 혼조';
}
