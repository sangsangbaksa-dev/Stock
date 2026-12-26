// 급변이 없는 합성 완료 일봉. 실제 시세가 아니다.
import {isKrxSession} from "../../public/krx-sessions.js";
import {recentHistoryDates,previousHistorySession} from "../../lib/krx-history-window.js";
export function quietDailyBars(count=26,first='20261020') {
  const start=Date.UTC(+first.slice(0,4),+first.slice(4,6)-1,+first.slice(6,8));
  const bars=[];for(let at=start;bars.length<count;at+=86400000){
    const day=new Date(at).toISOString().slice(0,10);if(!isKrxSession(day))continue;
    const date=day.replaceAll('-',''),c=10000+(bars.length%2)*50;
    bars.push({date,o:c,h:c+50,l:c-50,c,v:100000});
  }
  return bars;
}
export const quietDaily=(symbol,count=26,day='2026-12-04')=>({symbol,sessions:count,bars:recentHistoryDates(previousHistorySession(day),count).map((date,i)=>{const c=10000+i%2*50;return {date,o:c,h:c+50,l:c-50,c,v:100000};})});
