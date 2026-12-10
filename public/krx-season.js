// 연말 배당락 뒤 소형주 반등 창.
//
// 근거: 2012~2025년 KRX 전 종목 일봉(상장폐지 포함). 12월 결산 배당기준일(12/31) 직전의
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

const dayFormat=/^\d{4}-\d{2}-\d{2}$/;
const iso=ms=>new Date(ms).toISOString().slice(0,10);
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
const fixedClosed=day=>/-(12-25|01-01)$/.test(day)||day===yearEndClosure(+day.slice(0,4));

const tradingDay=(day,closed)=>!weekend(day)&&!fixedClosed(day)&&!closed.has(day);
function step(day,n,closed) {
  let d=day,left=Math.abs(n);
  const dir=Math.sign(n);
  while (left>0) { d=shift(d,dir); if (tradingDay(d,closed)) left--; }
  return d;
}
const closedSet=closed=>new Set(Array.isArray(closed)?closed.filter(d=>dayFormat.test(d)):
  closed&&typeof closed==='object'?Object.entries(closed).filter(([d,v])=>v===null&&dayFormat.test(d)).map(([d])=>d):[]);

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
  if (!dayFormat.test(day??'')) return {phase:'unknown'};
  const year=+day.slice(0,4);
  for (const y of [year,year-1]) {
    const w=krxYearEndWindow(y,closed);
    if (!w) continue;
    if (day>=w.exDate&&day<=w.exitDate) return {phase:'rebound',...w};
    if (day>=w.preStart&&day<w.exDate) return {phase:'pre',...w};
  }
  return {phase:'none'};
}

// 우선주·리츠 등을 빼고 시가총액 순위를 매긴다(보통주 코드는 끝자리 0).
export function krxCapRanks(listings) {
  const rows=(Array.isArray(listings)?listings:[])
    .filter(row=>/^\d{5}0$/.test(row?.symbol??'')&&(row.group==='ST'||row.market==='KONEX'&&row.group==='KN')&&
      Number.isFinite(row.marketCapEok)&&row.marketCapEok>0)
    .sort((a,b)=>b.marketCapEok-a.marketCapEok||a.symbol.localeCompare(b.symbol));
  return new Map(rows.map((row,i)=>[row.symbol,i+1]));
}

// 점검 파일에 남길 요약. 창 밖이면 null. 소형주 표시는 순위를 확인한 종목만.
export function krxSeasonPacket(day,{closed=[],ranks=new Map(),symbols=[]}={}) {
  const season=krxYearEndSeason(day,{closed});
  if (season.phase!=='pre'&&season.phase!=='rebound') return null;
  const small=symbols.filter(symbol=>ranks.get(symbol)>KRX_YEAR_END_SEASON.smallCapRank);
  return {kind:'year-end-small-cap',phase:season.phase,exDate:season.exDate,exitDate:season.exitDate,
    lastBuyDate:season.lastBuyDate,smallCapRank:KRX_YEAR_END_SEASON.smallCapRank,smallCaps:small,
    evidence:KRX_YEAR_END_SEASON.evidence,
    note:season.phase==='pre'?'배당락일 시가 전까지 소형주 확대는 서두르지 않아도 됩니다(과거 평균 기준, 차단 아님).':
      '배당락일~10거래일 뒤는 과거 소형주가 분산 바스켓으로 강했던 구간입니다. 한 종목 근거가 아니며 확대는 기존 검토를 그대로 거칩니다.'};
}

// 한 종목이 창 안의 소형주면 표시값, 아니면 null.
export function krxSeasonTag(packet,symbol) {
  const s=packet?.season;
  if (!s||!Array.isArray(s.smallCaps)||!s.smallCaps.includes(symbol)) return null;
  return {phase:s.phase,exDate:s.exDate,exitDate:s.exitDate};
}
