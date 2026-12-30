import {krxBarMs,validKrxCost} from './trade-case.js';

export const maxKrxHoldings=10;
export const maxKrxDebates=5;
const ticker=s=>typeof s==='string'&&/^[0-9A-Z]{6}$/.test(s)&&/\d/.test(s);
const weight=value=>Number.isInteger(value)&&value>=0&&value<=10000;
const roster=values=>Array.isArray(values)&&values.every(ticker)&&new Set(values).size===values.length;
const sameRoster=(a,b)=>roster(a)&&roster(b)&&a.length===b.length&&a.every(s=>b.includes(s));
const keyed=rows=>{
  const index=new Map();
  for (const row of Array.isArray(rows)?rows:[]) {
    if(ticker(row?.symbol)) index.set(row.symbol,index.has(row.symbol)?null:row);
  }
  return index;
};

export function validKrxPositions(positions) {
  if (!positions || typeof positions!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(positions))) return false;
  const entries=Object.entries(positions);
  return entries.every(([symbol,bps])=>ticker(symbol)&&weight(bps)) &&
    entries.reduce((sum,[,bps])=>sum+bps,0)<=10000 &&
    entries.filter(([,bps])=>bps>0).length<=maxKrxHoldings;
}

// Retain the known holding list before looking at available quotes. An omitted holding cannot count as checked.
// A present, validated all-zero book is explicit cash; only an absent book falls back to reference holdings.
export function krxPortfolioBaseline(positions,basket) {
  if (positions!=null) {
    if (!validKrxPositions(positions)) throw Error('positions.json 보유 비중 오류');
    return {version:1,source:'configured',symbols:Object.keys(positions).filter(symbol=>positions[symbol]>0).sort()};
  }
  return {version:1,source:'paper',symbols:(basket?.holdings??[]).map(row=>row.symbol).sort()};
}

function classify(row,fact,checkedAt) {
  const hasMarkers=row.trigger!=null||row.newsAt!=null||fact?.priceShock!=null||fact?.urgentPending===true;
  if (row.route==='urgent') {
    const when=Date.parse(row.quoteAt), published=Date.parse(row.newsAt);
    const valid=row.trigger==='price'&&row.newsAt==null || row.trigger==='news'&&
      when>published&&when-published<=5400000&&published<=checkedAt;
    return valid?'urgent':'urgent-pending';
  }
  if (row.route!=='skip'||hasMarkers) return 'urgent-pending';
  return 'ordinary';
}

// Score only observed downside from the current or carried completed candle. A news flag
// is not a loss estimate, and a fresh quote cannot make an old shock current again.
export function observedKrxDecline(row,fact) {
  const decline=value=>Number.isFinite(value)&&value>-1?Math.max(0,-value):null;
  const quote=Date.parse(row.quoteAt);
  const shockAge=quote-Date.parse(fact.priceShock?.at);
  const recentShock=shockAge>=0&&shockAge<=krxBarMs?decline(fact.priceShock.move):null;
  const current=decline(fact.move);
  return current===null&&recentShock===null?null:Math.max(current??0,recentShock??0);
}

export function planKrxPortfolio(packet,now=Date.parse(packet?.draft?.checkedAt)) {
  const draft=packet?.draft;
  const checkedAt=Date.parse(draft?.checkedAt);
  const rows=keyed(draft?.rows),facts=keyed(packet?.facts),days=keyed(packet?.daily);
  const issues=new Set((Array.isArray(packet?.issues)?packet.issues:[]).map(item=>item?.symbol));
  const base=packet?.portfolioBaseline;
  const configured=[...rows.values()].filter(row=>row?.currentBps>0).map(row=>row.symbol);
  const paper=(Array.isArray(packet?.paperBasket?.holdings)?packet.paperBasket.holdings:[]).map(row=>row?.symbol);
  const validRoster=roster(base?.symbols);
  const symbols=validRoster?base.symbols:[];
  const source=['configured','paper'].includes(base?.source)?base.source:null;
  const allCash=source==='configured'&&symbols.length===0;
  const weightsKnown=source!=='configured'||Array.isArray(draft?.rows)&&draft.rows.every(row=>weight(row?.currentBps));
  const hasRoster=base?.version===1&&validRoster&&symbols.length<=maxKrxHoldings
    && (source==='configured'?weightsKnown&&sameRoster(symbols,configured)&&
      configured.reduce((sum,symbol)=>sum+rows.get(symbol).currentBps,0)<=10000&&
      (!allCash||[...rows.values()].every(row=>row?.currentBps===0)):
      source==='paper'&&symbols.length>0&&configured.length===0&&sameRoster(symbols,paper));
  const age=+now-checkedAt;
  function verify(symbol,{needsWeight=false}={}){
    const row=rows.get(symbol),fact=facts.get(symbol),day=days.get(symbol);
    if (!row) return '목록에서 누락';
    const quote=Date.parse(row.quoteAt);
    if (!(age>=0&&age<krxBarMs&&checkedAt-quote>=0&&+now-quote<krxBarMs)||fact?.fresh!==true) return '최신 완료 시세 미확인';
    if (issues.has(symbol)||!Number.isSafeInteger(day?.sessions)||day.sessions<20) return '완료 일봉 또는 자료 미확인';
    if (needsWeight&&(!weight(row.currentBps)||row.currentBps===0)) return '보유 비중 미확인';
    return null;
  }
  const positions=symbols.map(symbol=>{
    const reason=verify(symbol,{needsWeight:source==='configured'});
    return {symbol,state:reason?'unverified':'checked',route:reason?null:classify(rows.get(symbol),facts.get(symbol),checkedAt),...(reason?{reason}:{})};
  });
  const verified=positions.filter(row=>row.state==='checked').length;
  const complete=Boolean(hasRoster&&draft?.state==='complete'&&age>=0&&age<krxBarMs&&
    Array.isArray(draft.rows)&&draft.rows.length>0&&verified===symbols.length&&rows.size===draft.rows.length
    && [...rows.values()].every(Boolean));
  const sweep={source,targetHoldings:maxKrxHoldings,expected:symbols.length,verified,complete,positions,
    ...(complete&&allCash?{allCash:true}:{}),
    reason:complete?null:!weightsKnown?'현재 비중이 확인되지 않은 종목이 있어 보유 전수 확인 및 모델 검토를 보류합니다.':allCash?'현금 100% 설정과 현재 점검 자료를 다시 확인하세요.':
      !symbols.length?'확인할 보유 종목이나 모의 바스켓이 없습니다.':
      '보유·모의 바스켓 전 종목의 자료를 확인할 때까지 모델 검토를 보류합니다.'};
  if (!complete) return {sweep,urgent:[],ordinary:[],debate:[]};

  const focus=new Set(symbols);
  const eligible=[...rows.values()].filter(row=>!verify(row.symbol)&&
    (source==='paper'||weight(row.currentBps))&&validKrxCost(packet.roundTripCostBps?.[row.symbol]));
  const move=symbol=>Math.abs(facts.get(symbol).move??0);
  const ordinary=packet.mode==='full' ? eligible.filter(row=>classify(row,facts.get(row.symbol),checkedAt)==='ordinary')
    .sort((a,b)=>Number(focus.has(b.symbol))-Number(focus.has(a.symbol))||move(b.symbol)-move(a.symbol)||a.symbol.localeCompare(b.symbol)) : [];
  // Full eligible screening pool, not selected debates or a trade recommendation.
  const debate=ordinary.filter(row=>{
    const fact=facts.get(row.symbol);
    return Number.isFinite(fact.move)&&Math.abs(fact.move)>=.01 ||
      Number.isFinite(fact.volume?.percent)&&fact.volume.samples>=3&&fact.volume.percent>=50;
  });
  const paperWeights=new Map((source==='paper'?packet.paperBasket.holdings:[]).map(row=>[row.symbol,row.paperBps]));
  const urgent=['full','urgent'].includes(packet.mode) ? eligible
    .filter(row=>classify(row,facts.get(row.symbol),checkedAt)==='urgent')
    .map(row=>{
      const held=focus.has(row.symbol);
      const bps=source==='configured'?row.currentBps:paperWeights.get(row.symbol);
      const decline=observedKrxDecline(row,facts.get(row.symbol))??0;
      // Use micro-basis-points so mathematically equal estimates have a stable tie-break.
      const impact=held&&weight(bps)?Math.round(bps*decline*1e6):0;
      return {symbol:row.symbol,impact,held,decline};
    })
    .sort((a,b)=>b.impact-a.impact||Number(b.held)-Number(a.held)||b.decline-a.decline||a.symbol.localeCompare(b.symbol,'en')) : [];
  return {sweep,urgent:urgent.map(row=>row.symbol),ordinary:ordinary.map(row=>row.symbol),debate:debate.map(row=>row.symbol)};
}
