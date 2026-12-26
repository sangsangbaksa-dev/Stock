// A recent daily sample is a sequence of sessions, not just twenty stored rows.
import {isKrxSession,krxKnown} from '../public/krx-sessions.js';
import {KRX_EVENT_GUARD,krxPostEventStatus} from '../public/krx-event-guard.js';
const valid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const prior=d=>new Date(Date.parse(d+'T00:00:00Z')-864e5).toISOString().slice(0,10);
const known=d=>d>=krxKnown.from&&d<=krxKnown.to;
function session(day,calendar){
  if(!valid(day))return null;
  if([0,6].includes(new Date(day+'T00:00:00Z').getUTCDay()))return false;
  if(Object.hasOwn(calendar,day)){
    const v=calendar[day];if(v===null)return false;
    const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
    return v&&time(v.open)&&time(v.close)&&v.open<v.close?true:null;
  }
  return known(day)?isKrxSession(day):null;
}
export function previousHistorySession(day,calendar={}){
  if(!valid(day))return null;
  for(let d=prior(day),i=0;i<45;i++,d=prior(d)){const open=session(d,calendar);if(open===null)return null;if(open)return d;}
  return null;
}
export function recentHistoryDates(last,count=20,calendar={}){
  if(!valid(last)||session(last,calendar)!==true||!Number.isSafeInteger(count)||count<1||count>100)return null;
  const out=[last];let d=last;
  while(out.length<count){d=previousHistorySession(d,calendar);if(!d)return null;out.push(d);}
  return out.reverse().map(d=>d.replaceAll('-',''));
}
export function hasRecentDailySessions(bars,last,calendar={}){
  const expected=recentHistoryDates(last,20,calendar),recent=Array.isArray(bars)?bars.slice(-20):[];
  return !!expected&&recent.length===expected.length&&recent.every((bar,i)=>bar?.date===expected[i]);
}

// A clear directional guard must be based on the sessions immediately before
// the packet's observation day, not just an internally continuous older series.
export function packetPostEventStatus(packet,symbol){
  const at=Date.parse(packet?.draft?.checkedAt);
  const day=Number.isFinite(at)?new Date(at+9*3600000).toISOString().slice(0,10):null;
  const previous=day?previousHistorySession(day):null;
  const fail=()=>({status:'unknown',reason:'직전 완료 거래일 일봉 미확인'});
  if(!previous||packet.historyQuality&&Object.hasOwn(packet.historyQuality,'previousTradingDay')&&packet.historyQuality.previousTradingDay!==previous)return fail();
  const found=Array.isArray(packet.daily)?packet.daily.filter(x=>x?.symbol===symbol):[];
  if(found.length!==1)return fail();
  const need=KRX_EVENT_GUARD.lookbackSessions+KRX_EVENT_GUARD.volumeWindow+1;
  const expected=recentHistoryDates(previous,need),bars=found[0].bars;
  const recent=Array.isArray(bars)?bars.slice(-need):[];
  if(!expected||recent.length!==need||recent.some((bar,i)=>bar?.date!==expected[i]))return fail();
  return krxPostEventStatus(bars);
}
