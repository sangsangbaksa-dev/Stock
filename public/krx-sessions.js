// 한국 증시 거래일. 화면과 급변 차단이 같은 휴장일 목록을 쓴다.
// 평일인데 쉬는 날. 기준은 유가증권시장 업무규정 제5조(공휴일·대체공휴일, 노동절, 12/31. 12/31이 쉬는 날이면 직전 거래일).
// 2026년: 거래소 공지로 확인된 날(6/3 지방선거, 7/17 제헌절, 연말 포함).
// 2027년: 1/1은 거래소 공지, 나머지는 우주항공청 2027년 월력요항의 공휴일에 위 규정을 적용한 날. 임시공휴일이 생기면 더한다.
// 터미널 쪽 운영 달력(lib/krx-market-calendar.js)의 휴장일은 모두 여기에도 있어야 한다(test/krx-event-guard.test.js).
export const krxClosed=new Set([
  '2026-01-01','2026-02-16','2026-02-17','2026-02-18','2026-03-02','2026-05-01','2026-05-05','2026-05-25','2026-06-03',
  '2026-07-17','2026-08-17','2026-09-24','2026-09-25','2026-10-05','2026-10-09','2026-12-25','2026-12-31',
  '2027-01-01','2027-02-08','2027-02-09','2027-03-01','2027-05-03','2027-05-05','2027-05-13','2027-07-19','2027-08-16',
  '2027-09-14','2027-09-15','2027-09-16','2027-10-04','2027-10-11','2027-12-27','2027-12-31',
]);
// 정규장이 늦게 열리는 날(한국시간). 근거는 lib/krx-market-calendar.js와 같다.
export const krxLateOpen=Object.freeze({'2027-01-04':'10:00'});
export const krxOpenAt=day=>krxLateOpen[day]??'09:00';
export function assertKnownSpecialOpen(day,entry){if(entry!==null&&Object.hasOwn(krxLateOpen,day)&&entry?.open!==krxLateOpen[day])throw Error(day+' 확인된 개장 시각과 다릅니다.');}
// 휴장일을 확인해 둔 기간. 이 밖의 날짜로는 '며칠 뒤 풀린다' 같은 약속을 하지 않는다.
export const krxKnown=Object.freeze({from:'2026-01-01',to:'2027-12-31'});
// day: 한국 날짜 'YYYY-MM-DD'. 목록이 없는 해(2026·2027년 밖)는 주말만 거른다.
export function isKrxSession(day){
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const t=Date.parse(day+'T00:00:00Z');
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==day)return false;
  return ![0,6].includes(new Date(t).getUTCDay())&&!krxClosed.has(day);
}
// Validated file calendars can declare exceptional weekday hours, but never
// create a session on a confirmed closure/weekend or override a known delay.
// Missing dates use the same bounded table/weekday approximation as before.
const hour=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function krxEvidenceSession(day,calendar){
  if(!isKrxSession(day))return null;
  const supplied=calendar&&typeof calendar==='object'&&Object.hasOwn(calendar,day);
  const entry=supplied?calendar[day]:{open:krxOpenAt(day),close:'15:30'};
  if(entry===null)return null;
  if(!entry||typeof entry.open!=='string'||typeof entry.close!=='string'||!hour.test(entry.open)||!hour.test(entry.close)||
    Object.hasOwn(krxLateOpen,day)&&entry.open!==krxLateOpen[day])return null;
  const open=Date.parse(day+'T'+entry.open+':00+09:00'),close=Date.parse(day+'T'+entry.close+':00+09:00');
  return close>open?{open,close}:null;
}
export const isKrxEvidenceDay=(day,calendar)=>!!krxEvidenceSession(day,calendar);
// A morning mark is not an exchange closing valuation.
export function isKrxClosingMark(day,at,calendar){
  const session=krxEvidenceSession(day,calendar);return !!session&&(typeof at==='number'?at:Date.parse(at))===session.close;
}
const dateInKst=at=>new Date(at+9*3600000).toISOString().slice(0,10);
const shiftDay=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
// Independent bounded calendar for proving an archived horizon already ended.
// Unknown future years must not be extrapolated into fabricated completion.
export function knownKrxHorizonClose(decisionAt,horizon,{next=false}={}){
  if(!Number.isFinite(decisionAt)||Math.abs(decisionAt)>8640000000000000-9*3600000||!Number.isSafeInteger(horizon)||horizon<1||horizon>20)return null;
  const day=dateInKst(decisionAt);if(day<krxKnown.from||day>krxKnown.to||!isKrxSession(day))return null;
  for(let d=next?shiftDay(day,1):day,count=0;d<=krxKnown.to;d=shiftDay(d,1)){
    if(!isKrxSession(d))continue;
    if(++count===horizon)return Date.parse(d+'T15:30:00+09:00');
  }
  return null;
}
// A filing can be observed on a weekend or holiday. Its next-session
// research starts strictly after that calendar day, not after a fictitious
// same-day trade. The horizon remains unknown outside the bounded calendar.
export function knownKrxObservationHorizonClose(observationDay,horizon){
 if(typeof observationDay!=='string'||observationDay<krxKnown.from||observationDay>krxKnown.to||!/^\d{4}-\d{2}-\d{2}$/.test(observationDay)||!Number.isFinite(Date.parse(observationDay+'T00:00:00Z'))||new Date(observationDay+'T00:00:00Z').toISOString().slice(0,10)!==observationDay||!Number.isSafeInteger(horizon)||horizon<1||horizon>20)return null;
 for(let d=shiftDay(observationDay,1),count=0;d<=krxKnown.to;d=shiftDay(d,1)){
  if(isKrxSession(d)&&++count===horizon)return Date.parse(d+'T15:30:00+09:00');
 }
 return null;
}
export function lastCompletedKrxSession(now=Date.now(),calendar){
  if(!Number.isFinite(now)||Math.abs(now)>8640000000000000-9*3600000)return null;
  let day=dateInKst(now);
  while(true){const session=krxEvidenceSession(day,calendar);if(session&&now>=session.close)return day;day=shiftDay(day,-1);}
}
// Portfolio marks are completed half-hour candles, never check timestamps.
export function isKrxValuationMark(at,calendar){
  const mark=typeof at==='number'?at:Date.parse(at);
  if(!Number.isFinite(mark)||Math.abs(mark)>8640000000000000-9*3600000)return false;
  const session=krxEvidenceSession(dateInKst(mark),calendar);
  return !!session&&session.open%1800000===0&&session.close%1800000===0&&mark>=session.open+1800000&&mark<=session.close&&(mark-session.open)%1800000===0;
}
export function missingCompletedKrxClose(at,now=Date.now(),calendar){
  const mark=typeof at==='number'?at:Date.parse(at),last=lastCompletedKrxSession(now,calendar);
  if(!isKrxValuationMark(mark,calendar)||!last||mark>now)return true;
  const day=dateInKst(mark);
  return day<last||day===last&&!isKrxClosingMark(day,mark,calendar);
}
export function nextKrxSessionClose(now=Date.now(),calendar){
  if(!Number.isFinite(now)||Math.abs(now)>8640000000000000-9*3600000)return null;
  for(let day=dateInKst(now),i=0;i<14;i++,day=shiftDay(day,1)){
    const session=krxEvidenceSession(day,calendar);if(session&&session.close>now)return session.close;
  }
  return null;
}
// True only for consecutive sessions under the same evidence calendar.
export function adjacentKrxSessions(previous,current,calendar){
  if(!isKrxEvidenceDay(previous,calendar)||!isKrxEvidenceDay(current,calendar)||previous>=current)return false;
  let day=current;do {day=shiftDay(day,-1);}while(!isKrxEvidenceDay(day,calendar));
  return day===previous;
}
// 화면이 시세를 스스로 다시 받을 시각(ms). at에 물어 session이라는 답을 받았을 때:
// 장중이면 every 뒤, 장 시작 전이면 그날 개장 직후(그 뒤에도 '시작 전'이라면 every 뒤), 그 밖이면 null.
const kstMs=9*3600000,afterOpenMs=5000;
export function nextQuoteAt(session,at,every){
  if(session==='open')return at+every;
  // 아직 한 번도 묻지 않은 화면(가려진 채 열린 탭)은 at이 시각이 아니다.
  if(session!=='before'||!Number.isFinite(at))return null;
  const day=new Date(at+kstMs).toISOString().slice(0,10),opened=Date.parse(day+'T'+krxOpenAt(day)+':00+09:00')+afterOpenMs;
  return at>=opened?at+every:opened;
}
