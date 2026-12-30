import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {krxSessionBounds} from './krx-feed.js';
import {parseKrxJson} from './krx-cli-message.js';
import {seoulDay} from './krx-universe.js';

// 확인된 평일 휴장일(null)과 개장 시각이 다른 날만 둔다.
// 2026년 말: KRX KIND 2026 올빼미공시 안내, 참고 표 마지막 두 행.
// https://kind.krx.co.kr/external/dst/notice/11637/[한국거래소]%202026년%20올빼미공시%20안내.pdf
// 2027년: 정부 「2027년 월력요항」(우주항공청, https://m.korea.kr/briefing/pressReleaseView.do?newsId=156768474)과
// 한국천문연구원 2027년 달력 자료의 관공서 공휴일·대체공휴일. 거래소는 관공서 공휴일에 쉰다.
// 2027-01-04 10시 개장, 종료는 평소와 같은 15:30: 2026-12-17 거래소 발표를 전한 기사 세 곳에서 같은 내용을 확인했다(KRX 원문은 열지 못함).
// https://news.bizwatch.co.kr/article/market/2026/12/17/0004, https://news.mtn.co.kr/article/2026121710063167746,
// https://www.digitaltoday.co.kr/en/view/140655/south-korean-stock-market-to-close-dec-30-reopen-jan-4-at-10-a-m
// 2027-12-31 연말 휴장은 아직 공지 전이라 넣지 않고 알림으로만 알린다.
const defaults=Object.freeze({...Object.fromEntries(['2026-12-25','2026-12-31','2027-01-01',
  '2027-02-08','2027-02-09','2027-03-01','2027-05-03','2027-05-05','2027-05-13','2027-07-19','2027-08-16',
  '2027-09-14','2027-09-15','2027-09-16','2027-10-04','2027-10-11','2027-12-27'].map(day=>[day,null])),
  '2027-01-04':Object.freeze({open:'10:00',close:'15:30'})});
const firstUnchecked='2027-12-31';
const dayMs=86400000;
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*dayMs).toISOString().slice(0,10);
const validDay=day=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day+'T00:00:00Z'))&&plus(day,0)===day;
const own=(value,key)=>Object.hasOwn(value,key);
const line=day=>JSON.stringify({[day]:{open:'10:00',close:'15:30'}});

function validEntry(day,value) {
  if(value===null)return true;
  if(!value||typeof value!=='object')return false;
  // 요일과 무관하게 시각 형식만 본다.
  try { return !!krxSessionBounds('2026-12-28',{'2026-12-28':value}); } catch { return false; }
}
async function readLocal(root) {
  let raw;
  try { raw=await readFile(join(root,'calendar.json'),'utf8'); }
  catch(error) { if(error.code==='ENOENT')return {}; throw error; }
  let local;
  try { local=parseKrxJson(raw,'calendar.json'); }
  catch(error) { throw Object.assign(error,{calendar:true}); }
  if(!local||typeof local!=='object'||Array.isArray(local))
    throw Object.assign(Error('calendar.json은 {"2027-01-04":null}처럼 날짜별로 적은 파일이어야 해요.'),{calendar:true});
  return local;
}

// 사용자가 적은 값이 우선한다. 다만 읽지 못한 값으로 확인된 휴장일을 다시 열거나 개장 시각을 바꾸지는 않는다.
// 연구용 일정은 유효한 사용자 설정을 우선한다. KIS 경로는 확정 휴장을 다시 열거나 특별 개장을 앞당길 수 없다.
export function krxOperatingCalendar(local) {
  if(!local||typeof local!=='object'||Array.isArray(local))throw Error('calendar.json must contain dated entries.');
  const calendar={...defaults,...local};
  for(const [day,hours] of Object.entries(defaults)){
    if(hours===null)calendar[day]=null;
    else if(own(local,day)&&local[day]!==null){
      const session=local[day];
      if(!validEntry(day,session))throw Error('calendar.json의 특별 개장 시간을 확인하세요.');
      const open=session.open<hours.open?hours.open:session.open;
      const close=session.close>hours.close?hours.close:session.close;
      calendar[day]=open>=close?null:{open,close};
    }
  }
  return calendar;
}

export async function readKrxOperatingCalendar(root,{forOrders=false}={}) {
  const local=await readLocal(root);
  if(forOrders)return krxOperatingCalendar(local);
  return {...defaults,...Object.fromEntries(Object.entries(local).filter(([day,value])=>!own(defaults,day)||validEntry(day,value)))};
}

export function nextKrxTradingDay(now,calendar) {
  let day=seoulDay(now);
  for(let i=0;i<30;i++,day=plus(day,1)) {
    let session;
    try { session=krxSessionBounds(day,calendar); } catch { return day; }
    if(session&&+now<session.end)return day;
  }
  return null;
}

// 앞으로 2주 안에 사람이 확인하거나 calendar.json에 적어야 할 것만 알린다.
export async function krxCalendarNotices(root,now=new Date()) {
  const local=await readLocal(root),calendar={...defaults,...local};
  const today=seoulDay(now),until=plus(today,14),notices=[];
  for(const [day,value] of Object.entries(local)) {
    if(!validDay(day)) {
      notices.push('calendar.json의 "'+day+'"은 날짜로 읽지 못해 무시했어요. 2027-01-04처럼 0을 채워 적으세요.');
    } else if(!validEntry(day,value)) {
      if(day>=today)notices.push('calendar.json의 '+day+' 값을 읽지 못했어요. 휴장은 null, 개장은 {"open":"10:00","close":"15:30"}처럼 적으세요.');
    } else if(value!==null&&defaults[day]===null&&day>=today) {
      notices.push(day+'은 확인된 휴장일인데 calendar.json에는 개장으로 적혀 있어요. 적은 값을 따르니 다시 확인하세요.');
    }
  }
  for(const year of new Set([today.slice(0,4),until.slice(0,4)])) {
    let day=year+'-01-01';
    while((calendar[day]===null||[0,6].includes(new Date(day+'T00:00:00Z').getUTCDay())))day=plus(day,1);
    if(day>=today&&day<=until&&!own(calendar,day))
      notices.push(day+'은 새해 첫 거래일이라 보통 10시에 열어요. KRX 공지를 확인한 뒤 .market-desk/kr/calendar.json에 '+line(day)+
        ' 를 적으세요. 10시 개장인데 적지 않으면 그날 점검이 모두 오류로 끝나요.');
  }
  if(until>=firstUnchecked&&!Object.keys(local).some(day=>day>=firstUnchecked))
    notices.push(firstUnchecked+'부터의 휴장일은 아직 확인해 두지 않았어요. KRX 공지를 보고 calendar.json에 적으세요.');
  return notices;
}
