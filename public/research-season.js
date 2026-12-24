// 전략 실험실의 '연말 배당락 창' 안내. 날짜는 이 기기에서 계산하고 아무것도 보내지 않는다.
// 창이 열리기 한 달 전부터 끝날 때까지만 보인다. 주문·승인과 연결되지 않는다.
import {krxYearEndCountdown} from './krx-season.js';

const SHOW_BEFORE_DAYS=30;
const kst=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const WEEK='일월화수목금토';
const names={lastBuy:'기준일이 12월 31일인 회사의 배당을 받는 마지막 매수일',ex:'배당락일 · 소형주 관찰 시작',lastSession:'올해 마지막 거래일',
  nextOpen:'새해 첫 거래일',exit:'소형주 관찰 끝(종가)'};
// 거래소가 새해 첫날 개장을 늦춘다고 알린 해만 적는다. 2027년: 한국거래소 2026-12-17 안내.
const lateOpen={'2027-01-04':'오전 10시 개장'};

export const kstToday=now=>kst.format(now);
export function seasonDate(date) {
  const [,m,d]=date.split('-').map(Number);
  return `${m}월 ${d}일(${WEEK[new Date(date+'T00:00:00Z').getUTCDay()]})`;
}
export function seasonLeft({daysLeft,sessionsLeft}) {
  if (daysLeft<0) return '지났어요';
  return daysLeft===0?'오늘이에요':`${daysLeft}일 뒤 · 거래일로 ${sessionsLeft}일`;
}
export function seasonView(now) {
  const count=krxYearEndCountdown(kstToday(now));
  if (!count) return null;
  const ex=count.steps.find(s=>s.key==='ex');
  if (count.phase==='none'&&ex.daysLeft>SHOW_BEFORE_DAYS) return null;
  const next=count.steps.find(s=>s.daysLeft>=0);
  const exit=count.steps.at(-1);
  return {
    headline:count.phase==='rebound'?`관찰 창이 열려 있어요. ${seasonDate(exit.date)} 종가에 끝나요(${seasonLeft(exit)}).`:
      `배당락일은 ${seasonDate(ex.date)}이에요(${seasonLeft(ex)}).`,
    rows:count.steps.map(s=>({key:s.key,name:names[s.key],date:s.date,day:seasonDate(s.date),left:seasonLeft(s),
      note:lateOpen[s.date]??'',state:s.daysLeft<0?'past':s===next?'next':'later'})),
  };
}

export function renderSeason(doc,now) {
  const host=doc.getElementById('season-window');
  if (!host) return null;
  const view=seasonView(now);
  host.hidden=!view;
  if (!view) return null;
  doc.getElementById('season-headline').textContent=view.headline;
  const list=doc.getElementById('season-dates');
  list.replaceChildren(...view.rows.map(row=>{
    const item=doc.createElement('li');
    item.dataset.state=row.state;
    const name=doc.createElement('span'),time=doc.createElement('time'),left=doc.createElement('small');
    name.textContent=row.name;
    time.textContent=row.day;time.setAttribute('datetime',row.date);
    left.textContent=row.note?row.left+' · '+row.note:row.left;
    item.append(name,time,left);
    return item;
  }));
  return view;
}

if (typeof document!=='undefined') {
  renderSeason(document,new Date());
  // 자정을 넘겨 다시 열어 본 탭도 오늘 기준으로 맞춘다.
  document.addEventListener('visibilitychange',()=>{if (document.visibilityState==='visible') renderSeason(document,new Date());});
}
