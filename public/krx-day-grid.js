// 자산 추이 아래 '일별 손익 달력' 계산.
// 평가 기록을 한국시간 날짜로 묶어 그날 마지막 평가액을 직전 거래일의 기록과 비교한다.
// 주말·알려진 휴장일 기록은 칸을 만들지 않고, 거래일 누락은 일별 손익으로 표시하지 않는다.
// 화면용 집계라 비중·매매 판단에는 쓰지 않는다.

import {isKrxEvidenceDay,adjacentKrxSessions,isKrxClosingMark} from './krx-sessions.js';

const kstDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const valid=point=>point&&Number.isFinite(Date.parse(point.t))&&Number.isFinite(point.value)&&point.value>0;
// 0=월 … 4=금, 5·6=주말
const weekday=day=>(new Date(day+'T00:00:00Z').getUTCDay()+6)%7;
const mondayOf=day=>{const at=new Date(day+'T00:00:00Z');at.setUTCDate(at.getUTCDate()-weekday(day));return at.toISOString().slice(0,10)};

// 변동 크기를 네 단계 진하기로 나눈다. 기준은 고른 기간 안의 가장 큰 변동.
const level=(pct,max)=>{
  const size=Math.abs(pct);
  if(size<0.005||!max) return 0;
  return Math.min(4,Math.max(1,Math.ceil(size/max*4)));
};

export function dayGrid(points,fromMs=0,calendar) {
  const list=Array.isArray(points)?points:[];
  const kept=list.filter(valid).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  const closes=new Map();
  for (const point of kept) closes.set(kstDay.format(new Date(point.t)),point);
  let previous=null, weekend=0, holidays=0;
  const days=[];
  const fromDay=fromMs?kstDay.format(new Date(fromMs)):'';
  for (const [day,point] of closes) {
    if (weekday(day)>4) { weekend+=1; continue; }
    if (!isKrxEvidenceDay(day,calendar)) { holidays+=1; continue; }
    const close=point.value,missingClose=!isKrxClosingMark(day,point.t,calendar),missingPrevious=previous!=null&&(!adjacentKrxSessions(previous.day,day,calendar)||previous.missingClose);
    const changePct=previous==null||missingPrevious||missingClose?null:(close/previous.close-1)*100;
    previous={day,close,missingClose};
    if(day>=fromDay)days.push({day,close,changePct,missingPrevious,missingClose,week:mondayOf(day),col:weekday(day)});
  }
  if (!days.length) return null;
  const moved=days.filter(entry=>entry.changePct!=null);
  const max=Math.max(0,...moved.map(entry=>Math.abs(entry.changePct)));
  for (const entry of days) {
    entry.tone=entry.changePct==null?'none':entry.changePct>=0.005?'up':entry.changePct<=-0.005?'down':'flat';
    entry.level=entry.changePct==null?0:level(entry.changePct,max);
  }
  const weeks=[];
  for (const entry of days) {
    let row=weeks.at(-1);
    if (!row||row.monday!==entry.week) { row={monday:entry.week,cells:Array(5).fill(null)}; weeks.push(row); }
    row.cells[entry.col]=entry;
  }
  const best=moved.reduce((top,entry)=>!top||entry.changePct>top.changePct?entry:top,null);
  const worst=moved.reduce((low,entry)=>!low||entry.changePct<low.changePct?entry:low,null);
  return {
    weeks,
    days:days.length,
    up:moved.filter(entry=>entry.tone==='up').length,
    down:moved.filter(entry=>entry.tone==='down').length,
    flat:moved.filter(entry=>entry.tone==='flat').length,
    best:best&&best.changePct>0?best:null,
    worst:worst&&worst.changePct<0?worst:null,
    weekend,holidays,missingPrevious:days.filter(entry=>entry.missingPrevious).length,missingCloses:days.filter(entry=>entry.missingClose).length,
    skipped:list.length-kept.length,
  };
}

const fmt=value=>(Math.round(Math.abs(value)*100)/100).toFixed(2);
export const dayChangeText=pct=>pct==null?'비교할 전날 기록 없음':(pct>=0.005?'+':pct<=-0.005?'−':'')+fmt(pct)+'%';

// 달력 아래 한 줄. 날짜 포맷('YYYY-MM-DD' → 표시용)은 화면에서 넘긴다.
export function dayGridSentence(view,dateText) {
  if (!view) return '평가 기록이 쌓이면 하루 단위 등락을 달력으로 보여 드려요.';
  const counted=view.up+view.down+view.flat;
  const parts=[counted?'오른 날 '+view.up+' · 내린 날 '+view.down+(view.flat?' · 보합 '+view.flat:''):view.days===1?'기록된 날이 하루뿐이라 아직 비교할 전날이 없어요.':'직전 거래일이 이어진 기록이 없어 일별 등락을 계산하지 못했어요.'];
  if (view.best) parts.push('가장 좋았던 날 '+dateText(view.best.day)+' '+dayChangeText(view.best.changePct));
  if (view.worst) parts.push('가장 나빴던 날 '+dateText(view.worst.day)+' '+dayChangeText(view.worst.changePct));
  if (view.weekend) parts.push('주말 기록 '+view.weekend+'일은 칸에서 뺌');
  if (view.holidays) parts.push('휴장일 기록 '+view.holidays+'일은 칸에서 뺌');
  if(view.missingPrevious)parts.push('직전 거래일 기록 없음 '+view.missingPrevious+'일 (마감 평가 누락 포함)');
  if(view.missingCloses)parts.push('마감 평가 미확인 '+view.missingCloses+'일(장중 포함)');
  if (view.skipped) parts.push('값이 비어 뺀 기록 '+view.skipped+'건');
  return parts.join(' · ');
}
