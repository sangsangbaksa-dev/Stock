// 보유 구간별로 평단과 계좌에서 관측한 가격만 사용한다. 실제 장중 최고가와 다를 수 있다.
export const EXIT_POLICY = 'observed-peak-v2';
export const HOLDING_TARGET=Object.freeze({minMinutes:300,maxDays:14});

// 주문 전송 시각을 실제 체결 시각으로 간주하지 않는다. 부분 체결 시 최초 확인 시각을 쓴다.
export function holdingStage(position,now){
  const age=+now-Date.parse(position?.fillObservedAt);
  if(!Number.isFinite(age)||age<0)return null;
  if(age<HOLDING_TARGET.minMinutes*60000)return 0;
  return age<=HOLDING_TARGET.maxDays*86400000?1:2;
}
export function trackPeaks(previous,holdings,orders,at){
  const next={};
  for(const h of holdings){
    if(!/^\d{6}$/.test(h.symbol)||!(h.shares>0&&h.avgPrice>0&&h.price>0))continue;
    const entry=orders.filter(o=>o.symbol===h.symbol&&o.side==='buy'&&o.filled>0).at(-1);
    const old=previous?.[h.symbol];
    const keep=old&&old.entry===entry?.id&&old.avg===h.avgPrice&&old.shares>=h.shares&&
      Number.isFinite(old.peak)&&old.peak>0&&typeof old.since==='string';
    const matched=entry?.source==='app'&&entry.filled>=h.shares&&
      Math.abs(entry.filledAmount/entry.filled-h.avgPrice)<=1;
    const filled=matched?(entry.firstFillObservedAt??(entry.status==='filled'?entry.updatedAt:null)):null;
    next[h.symbol]={entry:entry?.id,avg:h.avgPrice,shares:h.shares,since:keep?old.since:at,
      ...(filled&&Date.parse(filled)<=Date.parse(at)?{fillObservedAt:filled}:{}),
      peak:Math.max(h.avgPrice,h.price,keep?old.peak:0)};
  }
  return next;
}

export function exitReview(position,price){
  if(!position||![position.avg,position.peak,price].every(v=>Number.isFinite(v)&&v>0))return null;
  const high=Math.max(price,position.peak);
  const peakBps=Math.round((high/position.avg-1)*10000);
  const nowBps=Math.round((price/position.avg-1)*10000);
  const dropBps=peakBps-nowBps;
  let signal='관찰';
  if(nowBps<=-300 && dropBps>=400)signal='손절 검토';
  else if(peakBps>=500 && nowBps>60 && dropBps>=250 && dropBps*100>=peakBps*35)signal='익절 검토';
  else if(peakBps>=500 && nowBps<=60)signal=nowBps<0?'손절 검토':'수익 반납 주의';
  return {signal,peakBps,nowBps,dropBps,since:position.since};
}

export function exitSignal(position,price){
  const review=exitReview(position,price);
  return ['손절 검토','익절 검토'].includes(review?.signal)?review:null;
}

// 단타 권한과 당일 확인 수량이 모두 있는 경우에만 당일 고점 매도도 검토한다.
export function applyPeakExit(row,answer,position,price,authorizedIntraday=false){
  if(!row.held||row.sameDayLocked||(row.intradayExit&&authorizedIntraday!==true)||answer.modelAction!=='hold'||
     answer.action!=='hold'||answer.checks.some(c=>c.state==='hold'))return answer;
  const review=exitSignal(position,price);
  if(!review)return answer;
  const reason=review.signal+' · 관측 최고 '+(review.peakBps/100).toFixed(2)+'% → 현재 '+
    (review.nowBps/100).toFixed(2)+'% · '+(review.dropBps/100).toFixed(2)+'%p 하락';
  const {peakBps,nowBps,dropBps}=review;
  return {...answer,action:'sell',peakExit:review.signal,peakMetrics:{peakBps,nowBps,dropBps},reason,
    checks:answer.checks.map(c=>c.key==='risk'?{...c,state:'pass',detail:reason}:c)};
}
