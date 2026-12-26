import {isKrxEvidenceDay,adjacentKrxSessions,isKrxClosingMark} from './krx-sessions.js';
import {cleanIndustryLabel,groupKrxSectors} from './krx-industry.js';
import {ratioCompare,riskPct} from './krx-risk-ratio.js';

// 대시보드 '한도와 위험' 칸: 운영 규칙 한도(종목 수·종목 비중·업종 비중·현금)와
// 목표 대비 속도, 가장 나빴던 하루, 하루 변동성, 비용 부담을 결과 파일에서 다시 계산한다.
// 숫자는 portfolioView(site-data.js)가 만든 값만 쓴다. 확인할 수 없는 값은 통과로 치지 않는다.

// CLAUDE.md 6단계: 원화 모의 비중은 보유 최대 10개, 종목·업종별 30%, 현금 20% 이상.
export const KRX_PAPER_LIMITS=Object.freeze({maxHoldings:10,maxSymbolWeight:.30,maxSectorWeight:.30,minCash:.20});
// Row and detail must use the same exact won comparison as the summary.
export function holdingWeightStatus(view,h,limit=KRX_PAPER_LIMITS.maxSymbolWeight){
  const eq=view?.equity,w=h?.weight,v=h?.value,bps=Math.round(limit*10000);
  if(!view?.valued||view.valuationGap||!Number.isFinite(w)||!Number.isFinite(eq)||eq<=0)return {state:'unknown',text:'—'};
  const exact=Number.isSafeInteger(v)&&Number.isSafeInteger(eq);
  const diff=w-limit,cmp=exact?ratioCompare(v,eq,bps):Math.abs(diff)<=Number.EPSILON*4*Math.max(1,Math.abs(w),Math.abs(limit))?0:Math.sign(diff);
  const state=cmp>0?'over':'ok',text=Number.isFinite(v)?riskPct(v,eq,bps,state,'max'):riskPct(w,1,bps,state,'max');
  return {state,text};
}
// 사용자 목표(월 7~10%)와 docs/krx-claude-edge.md 13년 검증의 최고치(연 11%).
export const KRX_GOAL=Object.freeze({monthLow:.07,monthHigh:.10,bestTestedYear:.11});
const monthSessions=21,minPaceSessions=20;

export const kstDay=t=>new Date((typeof t==='number'?t:Date.parse(t))+9*3600000).toISOString().slice(0,10);
// 0.07*100이 7.000000000000001로 찍히지 않게 정리한 % 숫자.
const pctNum=x=>+(x*100).toFixed(2);
// 30분 평가 기록에서 거래일마다 마지막 평가액만 남긴다.
export function dailyCloses(history,calendar){
  const by=new Map();
  for(const p of Array.isArray(history)?history:[]){
    if(!Number.isFinite(p?.v)||p.v<=0||!Number.isFinite(Date.parse(p?.t)))continue;
    const day=kstDay(p.t),prior=by.get(day);
    if(isKrxEvidenceDay(day,calendar)&&(!prior||Date.parse(p.t)>Date.parse(prior.at)))by.set(day,{day,v:p.v,at:p.t});
  }
  return [...by.values()].sort((a,b)=>a.day.localeCompare(b.day));
}

// The first observed account mark is not necessarily the replay's first
// trading day. Capital is a daily baseline only on the actual start date.
function leadingCloseGap(view,closes){
  if(!closes.length||!Object.hasOwn(view,'startedAt'))return false;
  const start=Date.parse(view.startedAt);
  return !Number.isFinite(start)||kstDay(start)!==closes[0].day;
}

function limitRows(view,L){
  // 모의 계좌가 없는 파일은 '보유 없음'이 아니라 확인할 수 없는 것이다.
  if(view.capital===null)return [['count','보유 종목 수',L.maxHoldings,`최대 ${L.maxHoldings}종목`],['symbol','가장 큰 종목',L.maxSymbolWeight,`한도 ${pctNum(L.maxSymbolWeight)}%`],
    ['sector','가장 큰 업종',L.maxSectorWeight,`한도 ${pctNum(L.maxSectorWeight)}%`],['cash','현금 비중',L.minCash,`최소 ${pctNum(L.minCash)}%`]]
    .map(([key,label,limit,note])=>({key,label,value:null,limit,state:'unknown',text:'—',note}));
  const H=view.holdings||[],eq=view.valued&&!view.valuationGap?view.equity:null;
  const weighted=!view.valuationGap&&H.every(h=>Number.isFinite(h.weight));
  const top=weighted&&H.length?[...H].sort((a,b)=>Number.isSafeInteger(a.value)&&Number.isSafeInteger(b.value)?b.value-a.value:b.weight-a.weight)[0]:null;
  const compare=(value,weight,limit)=>{
    if(Number.isSafeInteger(value)&&Number.isSafeInteger(eq)&&eq>0&&Number.isSafeInteger(limit*10000))return ratioCompare(value,eq,Math.round(limit*10000));
    const diff=weight-limit;return Math.abs(diff)<=Number.EPSILON*4*Math.max(1,Math.abs(weight),Math.abs(limit))?0:Math.sign(diff);
  };
  const display=(value,weight,limit,status,direction)=>{
    if(Number.isFinite(value)&&eq>0)return riskPct(value,eq,Math.round(limit*10000),status,direction);
    return riskPct(weight,1,Math.round(limit*10000),status,direction);
  };
  // Use the same canonical group keys as the portfolio exposure guard.
  // Unknown sectors are not a single proven group and cannot be declared safe.
  const sectors=new Map(),roster=Array.isArray(view.sectorRoster)?view.sectorRoster:[],known=new Set(roster.map(r=>r.symbol));
  const metadata=[...roster,...H.filter(h=>!known.has(h.symbol))],groups=groupKrxSectors(metadata);
  const keys=new Map(metadata.map((r,i)=>[r.symbol,groups[i]]));let unknownSector=false;
  H.forEach(h=>{
    const key=keys.get(h.symbol);if(!key){unknownSector=true;return;}
    const label=cleanIndustryLabel(h.sector);
    const group=sectors.get(key)??{label:label||'업종 코드 '+h.sectorCode,weight:0,value:0};
    if(label&&group.label.startsWith('업종 코드 '))group.label=label;
    group.weight+=h.weight??0;group.value=group.value!==null&&Number.isSafeInteger(h.value)&&Number.isSafeInteger(group.value+h.value)?group.value+h.value:null;sectors.set(key,group);
  });
  const topSector=[...sectors.values()].sort((a,b)=>(Number.isSafeInteger(a.value)&&Number.isSafeInteger(b.value)?b.value-a.value:b.weight-a.weight)||a.label.localeCompare(b.label,'ko'))[0]??null;
  const cash=eq>0&&Number.isFinite(view.cash)?view.cash/eq:null;
  const stockState=!H.length?'ok':!top?'unknown':compare(top.value,top.weight,L.maxSymbolWeight)>0?'over':'ok';
  const sectorState=!H.length?'ok':!weighted?'unknown':topSector&&compare(topSector.value,topSector.weight,L.maxSectorWeight)>0?'over':unknownSector||!topSector?'unknown':'ok';
  const cashState=cash===null?'unknown':compare(view.cash,cash,L.minCash)<0?'over':'ok';
  return [
    {key:'count',label:'보유 종목 수',value:H.length,limit:L.maxHoldings,state:H.length<=L.maxHoldings?'ok':'over',
      text:`${H.length} / ${L.maxHoldings}`,note:`최대 ${L.maxHoldings}종목`},
    {key:'symbol',label:'가장 큰 종목',value:top?.weight??null,limit:L.maxSymbolWeight,
      state:stockState,
      text:!H.length?'보유 없음':top?display(top.value,top.weight,L.maxSymbolWeight,stockState,'max'):'—',note:top?`${top.name} · 한도 ${pctNum(L.maxSymbolWeight)}%`:`한도 ${pctNum(L.maxSymbolWeight)}%`},
    {key:'sector',label:'가장 큰 업종',value:weighted?topSector?.weight??null:null,limit:L.maxSectorWeight,
      state:sectorState,
      text:!H.length?'보유 없음':weighted&&topSector?display(topSector.value,topSector.weight,L.maxSectorWeight,sectorState,'max'):'—',
      note:(topSector?`${topSector.label} · 한도 ${pctNum(L.maxSectorWeight)}%`:`한도 ${pctNum(L.maxSectorWeight)}%`)+(unknownSector?' · 업종 미상 종목 있음':'')},
    {key:'cash',label:'현금 비중',value:cash,limit:L.minCash,state:cashState,
      text:cash===null?'—':display(view.cash,cash,L.minCash,cashState,'min'),note:`최소 ${pctNum(L.minCash)}%`},
  ];
}

// 첫 화면 한 줄 요약. 하나라도 한도 밖이면 over, 확인 못 한 것이 있으면 unknown이고 '모두'라고 하지 않는다.
export function limitSummary(limits){
  const of=s=>limits.filter(l=>l.state===s),over=of('over'),unknown=of('unknown'),ok=of('ok').length;
  const list=rows=>rows.map(l=>l.label+(l.text&&l.text!=='—'?' '+l.text:'')).join(', ');
  if(!over.length&&!unknown.length)return {state:'ok',text:`한도 ${limits.length}개를 모두 지키고 있어요`};
  return {state:over.length?'over':'unknown',text:[over.length?`한도 밖 ${over.length}개: ${list(over)}`:'',
    unknown.length?`확인 못 한 한도 ${unknown.length}개: ${list(unknown)}`:'',ok?`지키는 한도 ${ok}개`:''].filter(Boolean).join(' · ')};
}

export function riskBoard(view,{limits=KRX_PAPER_LIMITS,goal=KRX_GOAL}={}){
  const closes=view?.valued?dailyCloses(view.history,view.valuationCalendar):[];
  const complete=c=>isKrxClosingMark(c.day,c.at,view.valuationCalendar),gapAt=(c,i)=>i>0&&!adjacentKrxSessions(closes[i-1].day,c.day,view.valuationCalendar);
  const leadingGap=leadingCloseGap(view,closes),gaps=closes.filter(gapAt).length+(leadingGap?1:0),missingCloses=closes.slice(0,-1).filter(c=>!complete(c)).length,
    pendingClose=closes.length>0&&!complete(closes.at(-1)),missingDays=gaps+missingCloses;
  const changes=closes.flatMap((c,i)=>{
    if(!complete(c)||gapAt(c,i)||i===0&&leadingGap||i>0&&!complete(closes[i-1]))return [];
    const r=c.v/(i?closes[i-1].v:view.capital)-1;
    return Number.isFinite(r)?[{day:c.day,r}]:[];
  });
  const rets=changes.map(x=>x.r),sessions=closes.filter(complete).length;
  // Only full regular closes support completed-day volatility and monthly pace.
  const monthly=view?.valued&&sessions>=minPaceSessions&&!missingDays&&!pendingClose&&view.equity>0&&view.equity===closes.at(-1)?.v?Math.pow(view.equity/view.capital,monthSessions/sessions)-1:null;
  const pace={sessions,monthly,goal,
    state:monthly===null?'unknown':monthly>=goal.monthLow?'ok':'over',
    note:monthly===null?(view?.valued?`${sessions}거래일 기록 (마감) · ${missingDays?'누락된 거래일 또는 마감 평가가 있어 월 환산 보류':pendingClose?'최근 장중 평가라 월 환산 보류':minPaceSessions+'거래일부터 월로 환산해요'}`:'평가 불가')
      :`${sessions}거래일 기준 · 목표 월 ${pctNum(goal.monthLow)}~${pctNum(goal.monthHigh)}%`+(monthly>=goal.monthLow?'':'보다 낮음')};
  let worst=null;
  changes.forEach(c=>{if(worst===null||c.r<worst.r)worst=c;});
  const mean=rets.length?rets.reduce((a,b)=>a+b,0)/rets.length:null;
  const vol=rets.length>=5?Math.sqrt(rets.reduce((a,b)=>a+(b-mean)**2,0)/(rets.length-1)):null;
  const total=view?.costs?.total??0;
  const cost={bps:view?.capital>0?total/view.capital*1e4:null,
    // 비용 빼기 전에 번 돈 중 비용으로 나간 몫. 비용 전 수익이 0 이하이면 '전부'라 비율이 의미 없다.
    shareOfGain:!view?.valuationGap&&Number.isFinite(view?.preCostPnl)&&view.preCostPnl>0?total/view.preCostPnl:null,
    preCostPnl:view?.preCostPnl??null,total};
  return {limits:limitRows(view||{},limits),pace,worstDay:worst,downDays:rets.filter(r=>r<0).length,dailyVol:vol,missingDays,missingCloses,pendingClose,cost};
}

// 13년 검증 결과를 월로 바꾼 값. 목표와의 차이를 숨기지 않으려고 같이 보여 준다.
export const bestTestedMonthly=Math.pow(1+KRX_GOAL.bestTestedYear,1/12)-1;

// ── 하루 변화 · 기간 수익 · 낙폭 ─────────────────────────────
// 마지막 거래일의 마지막 평가액에서 직전 거래일 평가액을 뺀 값. 첫날은 원금이 기준이다.
export function dayChangeMissing(view){
  const closes=view?.valued?dailyCloses(view.history,view.valuationCalendar):[];
  return closes.length===1?leadingCloseGap(view,closes):closes.length>1&&(!adjacentKrxSessions(closes.at(-2).day,closes.at(-1).day,view.valuationCalendar)||!isKrxClosingMark(closes.at(-2).day,closes.at(-2).at,view.valuationCalendar));
}
export function dayChange(view){
  const closes=view?.valued&&view.capital>0?dailyCloses(view.history,view.valuationCalendar):[];
  if(!closes.length)return null;
  const last=closes.at(-1),prev=closes.at(-2)??null,from=prev?prev.v:view.capital;
  if(!(from>0)||!prev&&leadingCloseGap(view,closes)||prev&&(!adjacentKrxSessions(prev.day,last.day,view.valuationCalendar)||!isKrxClosingMark(prev.day,prev.at,view.valuationCalendar)))return null;
  return {day:last.day,prevDay:prev?.day??null,prevAt:prev?.at??null,at:last.at,from,to:last.v,pnl:last.v-from,pct:last.v/from-1};
}

// 종목의 같은 하루 변화. pct는 주가 등락, pnl은 그날 사고판 금액과 비용까지 넣은 내 손익이다.
// 모든 종목(정리한 종목 포함)의 pnl을 더하면 계좌의 하루 변화와 같다. 근거가 하나라도 비면 null.
export function holdingDayChange(view,h,day=dayChange(view)){
  if(!day||!h)return null;
  const asOf=Date.parse(day.at),prevAt=day.prevAt==null?null:Date.parse(day.prevAt),units=Object.hasOwn(h,'units')?h.units:0,fills=h.fills||[];
  if(!Number.isFinite(asOf)||day.prevDay&&!(Number.isFinite(prevAt)&&prevAt<asOf)||!Number.isFinite(units)||units<0||fills.some(f=>!(Date.parse(f.at)<asOf)))return null;
  // A symbol can have a newer individual close than the last common account
  // mark. Only the exact endpoints used by the account are comparable.
  const series=(h.series||[]).filter(p=>Number.isFinite(p?.v)&&p.v>0);
  const atMark=t=>{const matches=series.filter(p=>Date.parse(p.t)===t);return matches.length===1?matches[0]:null;};
  const last=atMark(asOf),prev=prevAt===null?null:atMark(prevAt);
  if(units>0&&(!last||last.v!==h.mark))return null;
  let before=units,flow=0;
  // Fills at a bar open equal to the preceding mark were executed after
  // that mark (including a late previous-day fill after a data gap).
  for(const f of fills)if(prevAt===null||Date.parse(f.at)>=prevAt){
    const gross=Number.isFinite(f.gross)?f.gross:f.units*f.price;
    if(f.side==='buy'){before-=f.units;flow-=gross+(f.fee||0);}
    else{before+=f.units;flow+=gross-(f.fee||0)-(f.tax||0);}
  }
  if(before<0||before>0&&!prev||!Number.isFinite(flow))return null;
  // A closed position has zero exposure even if it has no closing quote.
  // Its realized cash flows remain part of the account interval.
  return {day:day.day,pct:prev&&last?last.v/prev.v-1:null,pnl:units*(last?.v??0)-before*(prev?.v??0)+flow};
}

// 최근 n거래일 수익. 기준은 그 기간 바로 앞 기록일의 마지막 평가액(없으면 원금).
export function periodReturn(view,days=0){
  const closes=view?.valued&&view.capital>0?dailyCloses(view.history,view.valuationCalendar):[];
  if(!closes.length)return null;
  const sessions=days>0?Math.min(days,closes.length):closes.length,start=closes[closes.length-sessions-1]??null;
  const from=start?start.v:view.capital,last=closes.at(-1);
  if(!(from>0))return null;
  const base=dailyCloses(view.baselineHistory,view.valuationCalendar),baseLast=base.at(-1);
  const baseFrom=start?base.find(c=>c.day===start.day)?.v:view.capital;
  const window=closes.slice(Math.max(0,closes.length-sessions-1));
  const gapped=!start&&leadingCloseGap(view,closes)||window.some((c,i)=>i>0&&(!adjacentKrxSessions(window[i-1].day,c.day,view.valuationCalendar)||!isKrxClosingMark(window[i-1].day,window[i-1].at,view.valuationCalendar)));
  return {sessions,whole:!start,short:days>closes.length,gapped,fromDay:start?.day??null,pnl:last.v-from,pct:last.v/from-1,
    baselinePct:baseLast?.day===last.day&&baseFrom>0?baseLast.v/baseFrom-1:null};
}

// 지금 고점 대비 얼마나 내려와 있는지. 고점은 원금과 평가 기록 중 가장 높은 값이다.
export function drawdownNow(view){
  const vs=view?.valued&&view.capital>0?(view.history||[]).map(p=>p.v).filter(Number.isFinite):[];
  return vs.length?1-vs.at(-1)/Math.max(view.capital,...vs):null;
}

// 보유 표 순서. 값을 모르는 종목은 어느 기준이든 맨 아래에 둔다.
export const holdingSorts=Object.freeze({weight:r=>r.h.value,pl:r=>r.h.unrealized,day:r=>r.day?.pct});
export function holdingRows(view,sort='weight'){
  const day=dayChange(view),key=holdingSorts[sort]||holdingSorts.weight;
  const rank=r=>{const v=key(r);return Number.isFinite(v)?v:-Infinity;};
  return (view?.holdings||[]).map(h=>({h,day:holdingDayChange(view,h,day)}))
    .sort((a,b)=>rank(b)===rank(a)?0:rank(b)>rank(a)?1:-1);
}
