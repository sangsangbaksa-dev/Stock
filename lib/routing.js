import {isUsEquity} from '../public/us-equities.js';

export const maxDebates = 5;
export const actions = ['buy','sell','hold'];

function rowsForSymbols(rows, symbols, error) {
  if (!Array.isArray(rows) || rows.length!==symbols.length) throw Error(error);
  const indexed = new Map(rows.map(row=>[row?.symbol,row]));
  if (indexed.size!==symbols.length || symbols.some(symbol=>!indexed.has(symbol))) throw Error(error);
  return symbols.map(symbol=>indexed.get(symbol));
}

function note(value) {
  if (typeof value!=='string' || !value.trim()) throw Error('종목별 근거 누락');
  return value.trim().slice(0,140);
}

export function routeSymbols(rows, markets, articles, now) {
  const indexed = new Map(markets.map(item=>[item.symbol,item]));
  const requested = rowsForSymbols(rows, [...indexed.keys()],'토론 분류는 10종목을 각각 포함해야 합니다');
  const ranked = requested.map(row=>{
    const {symbol,route,priority,newsId} = row;
    if (!['debate','urgent','skip'].includes(route) || !Number.isInteger(priority) || priority<0 || priority>100) {
      throw Error('토론 분류 형식 오류');
    }
    const market = indexed.get(symbol);
    const age = article=>now-Date.parse(article.at);
    const source = articles.find(article=>article.id===newsId && article.symbols.includes(symbol)
      && age(article)>=0 && age(article)<=90*60000 && article.source!=='출처 미제공');
    const quoteAt = market.quoteAt || null;
    const sources = source ? [{source:source.source,url:source.url,at:source.at}] : [];
    const shock = Math.abs(market.move || 0)>=0.04;
    if (route==='urgent' && source && !(Date.parse(quoteAt)>Date.parse(source.at))) {
      return {symbol,route:'urgent',priority,waiting:true,note:'뉴스 발표 이후 시세 확인 대기',quoteAt,newsAt:source.at,sources};
    }
    if (!market.tradable) return {symbol,route:'skip',priority,note:'비교 가능한 최신 시세 부족',quoteAt,sources};
    if (route==='urgent' && (source || shock)) {
      return {symbol,route,priority,note:note(row.note),trigger:source?'최근 관련 뉴스':'직전 봉 대비 4% 이상 변동',
        quoteAt,newsAt:source?.at || null,sources};
    }
    return {symbol,route:route==='urgent'?'debate':route,priority,note:note(row.note),quoteAt,sources,
      invalidate:typeof row.invalidate==='string'?row.invalidate.trim().slice(0,120):''};
  });
  const debate = ranked.filter(row=>row.route==='debate').sort((a,b)=>b.priority-a.priority).slice(0,maxDebates);
  const admitted = new Set(debate.map(row=>row.symbol));
  return ranked.map(row=> row.route==='debate' && !admitted.has(row.symbol)
    ? {...row,route:'skip',note:'이번 스캔 토론 한도에 따라 대기'} : row);
}

export function parseOpinions(items,symbols,allowedOrigins={}) {
  return rowsForSymbols(items,symbols,'종목별 평가 형식 오류').map(item=>{
    if (!actions.includes(item.action)) throw Error('종목별 판단 값 오류');
    const origins=Array.isArray(item.origins)?[...new Set(item.origins.filter(origin=>allowedOrigins[item.symbol]?.includes(origin)))]:[];
    return {symbol:item.symbol,action:item.action,note:note(item.note),origins};
  });
}

export function clearance(routes, debate, jury, risk) {
  return Object.fromEntries(routes.filter(row=>row.route!=='skip' && !row.waiting).map(({symbol,route})=>{
    const riskOpinion=risk?.rows[0]?.items?.find(item=>item.symbol===symbol);
    if (risk?.status!=='ok' || !riskOpinion?.origins?.length || riskOpinion.action==='hold') return [symbol,'hold'];
    if (route==='urgent') return [symbol,riskOpinion.action];
    if (debate?.status!=='ok' || jury?.status!=='ok') return [symbol,'hold'];
    const supportingRoles=new Set();
    for (const juror of jury.rows) {
      const vote=juror.items?.find(item=>item.symbol===symbol);
      if (juror.available && vote?.origins?.length && vote.action===riskOpinion.action) supportingRoles.add(juror.role);
    }
    return [symbol,supportingRoles.size>=2?riskOpinion.action:'hold'];
  }));
}

export function parseOrders(items, allowed, positions, symbolCap) {
  return rowsForSymbols(items,Object.keys(allowed),'최종 판단에서 종목이 누락됐습니다').map(item=>{
    const {symbol,action,bps} = item;
    if (!actions.includes(action) || !Number.isInteger(bps) || bps<0 || bps>symbolCap
      || (action==='buy' && bps===0) || (action==='hold' && bps!==0)) throw Error('모의 거래 비중 형식 오류');
    const rationale = note(item.note);
    if (action==='buy' && !isUsEquity(symbol)) return {symbol,action:'hold',bps:0,note:'등록된 현물 주식만 매수할 수 있습니다.'};
    if (action==='hold') return {symbol,action,bps:0,note:rationale};
    if (action!==allowed[symbol]) return {symbol,action:'hold',bps:0,note:'토론 표결 또는 긴급 위험 검토와 일치하지 않음'};
    const current = positions.find(position=>position.symbol===symbol)?.bps || 0;
    if ((action==='buy' && bps<=current) || (action==='sell' && bps>=current)) {
      return {symbol,action:'hold',bps:0,note:'보유 비중과 조정 방향이 일치하지 않음'};
    }
    return {symbol,action,bps,note:rationale,invalidate:typeof item.invalidate==='string'?item.invalidate.trim().slice(0,120):''};
  });
}
