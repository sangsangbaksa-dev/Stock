// 신주 상장·희석 공시 뒤 모의 확대 차단.
//
// 근거: 2013~2026 KRX 전 종목 일봉(상장폐지 포함)에서 상장주식수가 하루에 1% 이상 늘었고
// 기준가 조정이 없던 날(유상증자·전환사채·신주인수권 행사로 새 주식이 상장된 날)을 사건으로 잡았다.
// 다음 거래일 시가에 산 경우 60거래일 동안 같은 날 적격 종목 평균보다
// 시총 상위 200개 밖에서는 −263bp(2013~2019, t −6.0), −348bp(2020~2026, t −6.9) 뒤졌다.
// 시총 상위 200개도 네 칸 모두 음수였다. 숫자는 docs/krx-claude-edge.md에 있다.
// 이 규칙은 매매 신호가 아니며 확대만 막는다. 유지와 축소는 그대로 된다.
import {isKrxSession,adjacentKrxSessions,krxKnown} from './krx-sessions.js';

export const KRX_DILUTION_GUARD=Object.freeze({
  lookbackSessions:120,
  lookbackDays:180,
  minRiseBps:100
});

// 희석을 예고하거나 확정하는 공식 공시 제목. 무상증자·감자·자기주식 소각은 포함하지 않는다.
// 교환사채는 새 주식을 찍지 않지만 자기주식이 시장에 풀리는 공급이라 같이 본다.
// 유가증권시장 행사 공시는 '전환청구권ㆍ신주인수권ㆍ교환청구권행사'처럼 세 권리를 한 제목에 묶는다.
// '신주인수권행사가액의조정' 같은 가격 조정 공시는 새 주식이 아니므로 뺀다.
const exerciseTitle=/(?:전환청구권|신주인수권|교환청구권)(?:\s*[ㆍ·・,/]\s*(?:전환청구권|신주인수권|교환청구권))*\s*행사(?!\s*가)/;
const dilutiveTitle=/(?<!무상)유상증자\s*결정|전환사채권?\s*발행\s*결정|신주인수권부\s*사채권?\s*발행\s*결정|교환사채권?\s*발행\s*결정|추가\s*상장/;
const withdrawnTitle=/철회|취소/;
export const krxDilutiveTitle=title=>typeof title==='string'&&(dilutiveTitle.test(title)||exerciseTitle.test(title))&&!withdrawnTitle.test(title);

const dayFormat=/^\d{4}-\d{2}-\d{2}$/;
const sharesOk=n=>Number.isSafeInteger(n)&&n>0;
const marketKey=m=>['KOSPI','KOSDAQ','KONEX'].includes(m)?m:null;
const validDay=day=>{
  if(typeof day!=='string'||!dayFormat.test(day))return false;
  const stamp=Date.parse(day+'T00:00:00Z');
  return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===day;
};
const daysBetween=(a,b)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/864e5);

// history: [{day:'YYYY-MM-DD', shares}] — 로컬에 하루 한 번 저장한 KIS 마스터 상장주식수.
// filings: [{publishedDate:'YYYY-MM-DD', title}] — 로컬 OpenDART 기록 중 이 종목 것.
// 확인한 증가나 희석 공시가 있으면 dilution, 기간을 다 덮었는데 없으면 clear,
// 저장 기록이 짧으면 partial(차단하지 않고 기간만 표시), 오늘 값이 없으면 unknown.
export function krxDilutionStatus({history=[],filings=[],day}={},guard=KRX_DILUTION_GUARD) {
  if (!validDay(day)) return {status:'unknown',reason:'기준일 없음'};
  if(!Number.isSafeInteger(guard?.minRiseBps)||guard.minRiseBps<=0||
    !Number.isSafeInteger(guard.lookbackSessions)||guard.lookbackSessions<=0||
    !Number.isSafeInteger(guard.lookbackDays)||guard.lookbackDays<0)return {status:'unknown',reason:'희석 확인 기준 오류'};
  const filing=(Array.isArray(filings)?filings:[])
    .filter(f=>validDay(f?.publishedDate)&&f.publishedDate<=day&&
      daysBetween(f.publishedDate,day)<=guard.lookbackDays&&krxDilutiveTitle(f.title))
    .sort((a,b)=>b.publishedDate.localeCompare(a.publishedDate))[0];
  if (filing) return {status:'dilution',source:'filing',date:filing.publishedDate,title:filing.title.slice(0,80)};
  const byDay=new Map();
  for(const r of Array.isArray(history)?history:[]) {
    if(!validDay(r?.day)||!isKrxSession(r.day)||r.day>day||!sharesOk(r.shares))continue;
    const prior=byDay.get(r.day);
    if(prior===null)continue;
    const market=marketKey(r.market);
    if(prior&&(prior.shares!==r.shares||prior.market&&market&&prior.market!==market))byDay.set(r.day,null);
    else byDay.set(r.day,{shares:r.shares,market:market??prior?.market??null});
  }
  const rows=[...byDay.entries()].sort(([a],[b])=>a.localeCompare(b)).slice(-guard.lookbackSessions-1)
    .map(([day,value])=>({day,shares:value?.shares??null,market:value?.market??null}));
  const today=rows.at(-1);
  if (!today||today.day!==day) return {status:'unknown',reason:'오늘 상장주식수 없음'};
  if(rows.some(r=>r.shares===null))return {status:'unknown',reason:'같은 날짜의 상장주식수 기록이 서로 다름'};
  const known=d=>d>=krxKnown.from&&d<=krxKnown.to;
  // Bound observed increases by recent actual sessions when the calendar is known.
  // Outside the verified calendar, use the conservative calendar-day filing window.
  let oldest=null;
  if(known(day)&&isKrxSession(day)){
    let date=new Date(day+'T00:00:00Z'),n=0;
    while(n<guard.lookbackSessions&&date.toISOString().slice(0,10)>krxKnown.from){
      date=new Date(+date-864e5);
      if(isKrxSession(date.toISOString().slice(0,10)))n++;
    }
    if(n===guard.lookbackSessions)oldest=date.toISOString().slice(0,10);
  }
  let latest=null,covered=0;
  for (let i=1;i<rows.length;i++) {
    // Market masters can report different share-count units. A transfer or
    // legacy/new metadata boundary is not a comparable same-source observation.
    const prev=rows[i-1],cur=rows[i];
    if(cur.market!==prev.market){covered=0;continue;}
    // Count the uninterrupted suffix ending at today's observation, not stored pairs.
    if(known(prev.day)&&known(cur.day)&&adjacentKrxSessions(prev.day,cur.day))covered++;
    else covered=0;
    if(oldest?cur.day<=oldest:daysBetween(cur.day,day)>guard.lookbackDays)continue;
    // 판정은 정확한 정수 교차 곱으로 하고, 반올림은 표시용으로만 합니다.
    const before=BigInt(rows[i-1].shares),scaled=(BigInt(rows[i].shares)-before)*10000n;
    if(scaled>=before*BigInt(guard.minRiseBps)) {
      const rounded=(scaled+before/2n)/before;
      latest={status:'dilution',source:'shares',date:rows[i].day,previousDay:rows[i-1].day,
        riseBps:rounded<=BigInt(Number.MAX_SAFE_INTEGER)?Number(rounded):null};
    }
  }
  if(latest)return latest;
  return covered>=guard.lookbackSessions?{status:'clear',sessions:covered}:{status:'partial',sessions:covered};
}

export function krxDilutionLabel(state) {
  if (state?.status==='dilution') {
    if(state.source==='filing')return state.date+' 희석 공시: '+state.title;
    // 구버전 기록의 비율은 사건 날짜와 다른 누적값일 수 있어 표시하지 않습니다.
    if(validDay(state.previousDay)&&state.previousDay<state.date&&Number.isSafeInteger(state.riseBps)&&state.riseBps>0)
      return state.date+' 상장주식수 +'+(state.riseBps/100).toFixed(1)+'% ('+state.previousDay+' 기록 대비)';
    return state.date+' 상장주식수 증가 확인';
  }
  if (state?.status==='clear') return '최근 '+state.sessions+'거래일 상장주식수 1% 이상 증가 미확인';
  if (state?.status==='partial') return '최근 연속 상장주식수 기록 '+state.sessions+'거래일분만 확인';
  return '상장주식수 미확인';
}
