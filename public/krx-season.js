// 연말 배당락 뒤 소형주 반등 창.
//
// 배당을 받으려고 사는 창이 아니다. 배당액을 먼저 정하고 배당기준일을 이듬해 봄으로 옮긴 회사가 많아
// (금융위 배당절차 개선) 연말에 들고 있어도 결산배당을 못 받을 수 있다. 여기 날짜는 기준일을 12/31로 둔 회사만 해당한다.
//
// 근거: 2012~2025년 KRX 전 종목 일봉(상장폐지 포함). 배당기준일 12/31 직전의
// 배당락일 시가에 시총 200위 밖 적격 종목(20일 거래대금 중앙값 4억 원 이상)을 동일가중으로 사서
// 10거래일 뒤 종가에 팔면 비용(편도 11.5bp)과 매도세를 빼고 평균 +420bp였다.
// 14년 중 14번 플러스, 다른 11개 달의 같은 자리보다 평균 409bp 높았다(t 5.3, 13/14년).
// 전반(2012~18) +474bp, 후반(2019~25) +365bp. 숫자와 스크립트는 docs/krx-season-edge.md.
//
// 열 종목만 무작위로 고르면 중앙값은 비슷하지만 하위 5%가 손실인 해가 절반이었다.
// 그래서 이 창은 매매 신호나 승인이 아니라 검토 맥락이다. 확대는 기존 검토권·배심·검증을 그대로 거친다.
// 배당락 전 며칠의 소형주 약세는 다른 달 월말과 다르지 않아(t −0.7) 막지 않고 표시만 한다.
export const KRX_YEAR_END_SEASON=Object.freeze({
  smallCapRank:200,
  preSessions:5,
  reboundSessions:10,
  evidence:Object.freeze({years:'2012-2025',netBps:420,vsOtherMonthsBps:409,t:5.3,positiveYears:'14/14',
    firstHalfBps:474,secondHalfBps:365,doc:'docs/krx-season-edge.md'}),
});

export const KRX_YEAR_END_DIVIDEND_NOTE='배당기준일은 회사마다 다릅니다. 이듬해 봄으로 옮긴 회사는 연말에 사도 결산배당을 받지 못하니 회사 공시의 배당기준일을 먼저 확인하세요.';

const dayFormat=/^\d{4}-\d{2}-\d{2}$/;
const iso=ms=>new Date(ms).toISOString().slice(0,10);
const validDay=day=>typeof day==='string'&&dayFormat.test(day)&&Number.isFinite(Date.parse(day+'T00:00:00Z'))&&iso(Date.parse(day+'T00:00:00Z'))===day;
const shift=(day,n)=>iso(Date.parse(day+'T00:00:00Z')+n*864e5);
const weekend=day=>[0,6].includes(new Date(day+'T00:00:00Z').getUTCDay());
// KRX가 해마다 쉬는 날. 연말 휴장일은 12/31이고, 그날이 주말이면 직전 평일이다
// (2016·2017·2022·2023년 일봉에서 12/30·12/29 거래가 없는 것으로 확인).
// 그 밖의 휴장은 운영 달력(calendar.json·krx-market-calendar.js)에서 받는다.
function yearEndClosure(year) {
  let d=`${year}-12-31`;
  while (weekend(d)) d=shift(d,-1);
  return d;
}
// 성탄절이 주말이면 다음 월요일이 대체공휴일이다(2023년부터, 관공서의 공휴일에 관한 규정). 2027년이 처음이다.
function christmasSubstitute(year) {
  let d=`${year}-12-25`;
  if (year<2023||!weekend(d)) return null;
  while (weekend(d)) d=shift(d,1);
  return d;
}
const fixedClosed=day=>{
  const year=+day.slice(0,4);
  return /-(12-25|01-01)$/.test(day)||day===yearEndClosure(year)||day===christmasSubstitute(year);
};

const tradingDay=(day,closed)=>!weekend(day)&&!fixedClosed(day)&&!closed.has(day);
function step(day,n,closed) {
  let d=day,left=Math.abs(n);
  const dir=Math.sign(n);
  while (left>0) { d=shift(d,dir); if (tradingDay(d,closed)) left--; }
  return d;
}
const closedSet=closed=>new Set(Array.isArray(closed)?closed.filter(validDay):
  closed&&typeof closed==='object'?Object.entries(closed).filter(([d,v])=>v===null&&validDay(d)).map(([d])=>d):[]);

// year년 12월 결산 배당의 배당락일(마지막 거래일 하루 전)과 반등 창.
// closed: 휴장일 배열이나 운영 달력 객체({'YYYY-MM-DD':null}).
export function krxYearEndWindow(year,closed=[]) {
  if (!Number.isSafeInteger(year)||year<2000||year>2100) return null;
  const set=closedSet(closed);
  let last=`${year}-12-31`;
  while (!tradingDay(last,set)) last=shift(last,-1);
  const exDate=step(last,-1,set);
  return {recordDate:`${year}-12-31`,lastSession:last,lastBuyDate:step(exDate,-1,set),exDate,
    preStart:step(exDate,-KRX_YEAR_END_SEASON.preSessions,set),
    exitDate:step(exDate,KRX_YEAR_END_SEASON.reboundSessions,set)};
}

// day(한국시간 YYYY-MM-DD)가 창의 어디쯤인지. pre: 배당락 전 5거래일, rebound: 배당락일~10거래일 뒤.
export function krxYearEndSeason(day,{closed=[]}={}) {
  if (!validDay(day)) return {phase:'unknown'};
  const year=+day.slice(0,4);
  for (const y of [year,year-1]) {
    const w=krxYearEndWindow(y,closed);
    if (!w) continue;
    if (day>=w.exDate&&day<=w.exitDate) return {phase:'rebound',...w};
    if (day>=w.preStart&&day<w.exDate) return {phase:'pre',...w};
  }
  return {phase:'none'};
}

// 화면용 남은 날짜. 창이 끝나지 않았으면 그 창, 끝났으면 다음 창의 날짜를 준다.
// daysLeft는 달력 날짜, sessionsLeft는 오늘 다음부터 그날까지의 거래일 수(지난 날은 null).
export function krxYearEndCountdown(day,{closed=[]}={}) {
  if (!validDay(day)) return null;
  const set=closedSet(closed),year=+day.slice(0,4);
  const window=[year-1,year].map(y=>krxYearEndWindow(y,closed)).find(w=>w&&day<=w.exitDate);
  if (!window) return null;
  const left=date=>{
    const daysLeft=Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/864e5);
    if (daysLeft<0) return {daysLeft,sessionsLeft:null};
    let sessionsLeft=0;
    for (let d=day;d<date;) { d=shift(d,1); if (tradingDay(d,set)) sessionsLeft++; }
    return {daysLeft,sessionsLeft};
  };
  const nextOpen=step(window.lastSession,1,set);
  const steps=[['lastBuy',window.lastBuyDate],['ex',window.exDate],['lastSession',window.lastSession],
    ['nextOpen',nextOpen],['exit',window.exitDate]].map(([key,date])=>({key,date,...left(date)}));
  return {day,phase:krxYearEndSeason(day,{closed}).phase,...window,nextOpen,steps};
}

// 같은 원본 행이 여러 번 들어와도 한 종목으로 세고, 동일 코드에 상충하는 근거가 있으면 순위/계획에서 제외합니다.
function uniqueEvidence(listings,fields){
  const rows=new Map(),conflicts=new Set();
  for(const row of Array.isArray(listings)?listings:[]){
    if(typeof row?.symbol!=='string'||!/^[0-9A-Z]{6}$/.test(row.symbol)||!/[0-9]/.test(row.symbol)||conflicts.has(row.symbol))continue;
    const prior=rows.get(row.symbol);
    if(!prior)rows.set(row.symbol,row);
    else if(fields.some(k=>!Object.is(row[k],prior[k]))){rows.delete(row.symbol);conflicts.add(row.symbol);}
  }
  return [...rows.values()];
}
// 우선주·리츠 등을 빼고 시가총액 순위를 매긴다(보통주 코드는 끝자리 0).
export function krxCapRanks(listings) {
  const rows=uniqueEvidence(listings,['market','group','marketCapEok'])
    .filter(row=>/^[0-9A-Z]{5}0$/.test(row.symbol)&&(row.group==='ST'||row.market==='KONEX'&&row.group==='KN')&&
      Number.isFinite(row.marketCapEok)&&row.marketCapEok>0)
    .sort((a,b)=>b.marketCapEok-a.marketCapEok||a.symbol.localeCompare(b.symbol));
  // The underlying pandas study uses rank(method='average'). Equal market
  // caps must share their average rank, not an arbitrary alphabetical ordinal,
  // particularly across the small-cap cutoff of rank > 200.
  const ranks=new Map();
  for(let i=0;i<rows.length;){
    let end=i+1;while(end<rows.length&&rows[end].marketCapEok===rows[i].marketCapEok)end++;
    const rank=(i+1+end)/2;
    for(let k=i;k<end;k++)ranks.set(rows[k].symbol,rank);
    i=end;
  }
  return ranks;
}

// 점검 파일에 남길 요약. 창 밖이면 null. 소형주 표시는 순위를 확인한 종목만.
export function krxSeasonPacket(day,{closed=[],ranks=new Map(),symbols=[]}={}) {
  const season=krxYearEndSeason(day,{closed});
  if (season.phase!=='pre'&&season.phase!=='rebound') return null;
  const small=symbols.filter(symbol=>ranks.get(symbol)>KRX_YEAR_END_SEASON.smallCapRank);
  return {kind:'year-end-small-cap',phase:season.phase,exDate:season.exDate,exitDate:season.exitDate,
    lastBuyDate:season.lastBuyDate,smallCapRank:KRX_YEAR_END_SEASON.smallCapRank,smallCaps:small,
    evidence:KRX_YEAR_END_SEASON.evidence,dividendNote:KRX_YEAR_END_DIVIDEND_NOTE,
    note:season.phase==='pre'?'배당락일 시가 전까지 소형주 확대는 서두르지 않아도 됩니다(과거 평균 기준, 차단 아님).':
      '배당락일~10거래일 뒤는 과거 소형주가 분산 바스켓으로 강했던 구간입니다. 한 종목 근거가 아니며 확대는 기존 검토를 그대로 거칩니다.'};
}

// 한 종목이 창 안의 소형주면 표시값, 아니면 null.
export function krxSeasonTag(packet,symbol) {
  const s=packet?.season;
  if (!s||!Array.isArray(s.smallCaps)||!s.smallCaps.includes(symbol)) return null;
  return {phase:s.phase,exDate:s.exDate,exitDate:s.exitDate};
}

// 창을 실제 모의 계좌로 옮길 때의 종목 수. 2012~2025년 무작위 바구니 2,000번씩(비용 포함, 10거래일):
// 10종목은 하위 5%가 14년 중 8년 손실, 30종목은 6년, 50종목은 3년(급변 종목 제외 시 30종목도 3년).
// 고르는 규칙은 어느 것도 무작위보다 낫지 않아(t<2.5) 순서는 정해진 씨앗의 무작위로 둔다.
// 전일 거래대금(기준가×전일 거래량) 4억 이상으로 적격을 거르면 20일 중앙값 기준과 평균 차이 20bp 이내였다.
export const KRX_SEASON_PLAN=Object.freeze({
  minCount:30,defaultCount:50,reserve:20,minTurnoverKrw:4e8,
  // 50종목 하위 5%의 최악 해(2015) −245bp, 하위 5% 평균 +164bp, 전체 동일가중 평균 +420bp.
  evidence:Object.freeze({p5WorstBps:-245,p5MeanBps:164,p5LossYears:'3/14',allMeanBps:420,
    doc:'docs/krx-season-edge.md',script:'tools/research/krx-edge-2026-12b/exdiv_size.py'}),
});

// 32비트 FNV-1a. 같은 배당락일이면 누구 PC에서나 같은 순서가 나온다.
function fnv(text) {
  let h=0x811c9dc5;
  for (const ch of text) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; }
  return h;
}

// 상장주 목록(kr:universe)으로 연말 창 모의 바구니를 만든다. 주문이 아니라 계획표다.
// amountKrw: 이 창에 쓸 원화(현금 20% 이상을 남긴 범위 안에서 운영자가 정함). 레버리지·신용은 쓰지 않는다.
export function krxSeasonPlan(listings,{year,closed=[],amountKrw,count=KRX_SEASON_PLAN.defaultCount}={}) {
  const window=krxYearEndWindow(year,closed);
  if (!window) return {ok:false,reason:'연도를 확인하지 못했습니다.'};
  if (!Number.isSafeInteger(count)||count<KRX_SEASON_PLAN.minCount||count>200)
    return {ok:false,reason:`종목 수는 ${KRX_SEASON_PLAN.minCount}~200개입니다. 더 적으면 과거에 하위 5%가 손실인 해가 많았습니다.`};
  if (!Number.isSafeInteger(amountKrw)||amountKrw<=0) return {ok:false,reason:'금액(원)을 양의 정수로 주세요.'};
  const ranks=krxCapRanks(listings);
  const eligible=uniqueEvidence(listings,['market','group','marketCapEok','name','blocked','entryBlock','basePrice','previousVolume']).filter(row=>
    (row.market==='KOSPI'||row.market==='KOSDAQ')&&row.group==='ST'&&row.blocked===null&&row.entryBlock===null&&
    ranks.get(row.symbol)>KRX_YEAR_END_SEASON.smallCapRank&&
    Number.isSafeInteger(row.basePrice)&&row.basePrice>0&&Number.isSafeInteger(row.previousVolume)&&row.previousVolume>=0&&row.basePrice*row.previousVolume>=KRX_SEASON_PLAN.minTurnoverKrw);
  const seed=window.exDate;
  const ordered=eligible.map(row=>({row,key:fnv(seed+':'+row.symbol)}))
    .sort((a,b)=>a.key-b.key||a.row.symbol.localeCompare(b.row.symbol)).map(x=>x.row);
  const perStockKrw=Math.floor(amountKrw/count);
  const picks=[],skipped=[];
  let i=0;
  for (;i<ordered.length&&picks.length<count;i++) {
    const row=ordered[i],shares=Math.floor(perStockKrw/row.basePrice);
    if (shares<1) { skipped.push(row.symbol); continue; }
    picks.push({symbol:row.symbol,name:row.name,market:row.market,basePrice:row.basePrice,shares,krw:shares*row.basePrice});
  }
  const reserve=[];
  for(;i<ordered.length&&reserve.length<KRX_SEASON_PLAN.reserve;i++){
    const row=ordered[i];
    if(Math.floor(perStockKrw/row.basePrice)<1){skipped.push(row.symbol);continue;}
    reserve.push(row.symbol);
  }
  const investedKrw=picks.reduce((s,p)=>s+p.krw,0);
  return {ok:picks.length===count,kind:'year-end-small-cap-plan',...window,seed,
    eligible:eligible.length,count,picked:picks.length,amountKrw,perStockKrw,investedKrw,
    picks,reserve,skippedTooPricey:skipped,
    entry:`${window.exDate} 시가(하루 늦으면 과거 평균 약 100bp 손해)`,exit:`${window.exitDate} 종가`,
    stressKrw:Math.round(investedKrw*KRX_SEASON_PLAN.evidence.p5WorstBps/1e4),
    guard:'unchecked',
    notes:[
      '모의 계획표입니다. 실제 주문은 내지 않으며 원장·검토권·kr:validate와 별개입니다.',
      '배당을 받으려는 계획이 아닙니다. 배당락일에 사면 이번 결산배당은 없고, 과거 수치에도 배당은 들어 있지 않습니다.',
      '배당락일 아침 kr:check 일봉으로 최근 5일 급변(±8%, ±4%+거래량 1.5배)·희석 차단 종목을 빼고 reserve 순서대로 채우세요.',
      '종목을 골라 바꾸지 마세요. 과거에 어떤 선택 규칙도 무작위보다 낫지 않았습니다.',
      '레버리지·신용·미수는 쓰지 않습니다. 현금 20% 이상은 이 금액 밖에 남겨 두세요.',
      '대주주 양도세 같은 제도가 바뀌면 효과가 줄 수 있습니다. 창이 끝나면 결과를 기록해 다음 해 판단에 씁니다.',
    ]};
}
