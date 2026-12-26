import {compareVolume} from './volume.js';
import {groupFor,limits} from './performance.js';

const halfHour = 30*60000;
const nyZone = 'America/New_York';
const nyDay = new Intl.DateTimeFormat('sv-SE',{timeZone:nyZone,dateStyle:'short'});
const nyOffset = new Intl.DateTimeFormat('en-US',{timeZone:nyZone,timeZoneName:'longOffset'});
const materialHeadline = /\b(?:earnings|quarterly results|financial results|guidance|profit warning|revenue forecast|merger|acquisition|takeover|buyout|bankruptcy|chapter 11|trading halt|sec charges|sec investigation|antitrust|fraud|indictment|fda approval|fda approves|fda rejects|recalls?|ceo resigns|ceo steps down|restatement|data breach)\b/i;

function localTime(day, clock) {
  const offset = nyOffset.formatToParts(new Date(day+'T12:00:00Z'))
    .find(part=>part.type==='timeZoneName').value.slice(3);
  return Date.parse(day+'T'+clock+':00'+offset);
}

export function calendarWindow(now) {
  const start=nyDay.format(now);
  const end=new Date(Date.parse(start)+10*86400000).toISOString().slice(0,10);
  return {start,end};
}

export function desktopSlot(now,calendar) {
  const day=nyDay.format(now);
  const slot=Math.floor(now.getTime()/halfHour)*halfHour;
  const sessions=calendar.map(row=>({...row,start:localTime(row.date,row.open),end:localTime(row.date,row.close)}))
    .sort((a,b)=>a.start-b.start);
  if (sessions.some(({start,end})=>!Number.isFinite(start) || !Number.isFinite(end)
    || start%halfHour || end%halfHour || start+halfHour>end)) throw Error('정규장 시간 오류');
  const session=sessions.find(row=>row.date===day && slot>=row.start && slot<=row.end);
  const next=sessions.find(row=>row.start>slot);
  const nextAt=session && slot<session.end ? slot+halfHour : next?.start;
  return {day,slot,session,nextAt:nextAt ? new Date(nextAt).toISOString() : null,
    full:!!session && (slot===localTime(day,'10:00') || slot===session.end-halfHour)};
}

function materialNews(article, symbol, slot, korean) {
  const published=Date.parse(article.at);
  return article.symbols.includes(symbol) && slot-published>=0 && slot-published<=90*60000
    && article.source!=='출처 미제공' && !!article.url && (korean ? article.material===true : materialHeadline.test(article.headline))
    && (korean || article.symbolCount===1 || article.headline.toUpperCase().split(/[^A-Z.]+/).includes(symbol));
}

export function articleEventKey(symbol,article) {
  const id=article.providerId;
  const usable=typeof id==='number'&&Number.isFinite(id)&&id!==0 ||
    typeof id==='string'&&id.trim().length>0&&id.length<=512&&!/[\u0000-\u001f\u007f]/.test(id);
  return symbol+':article:'+(usable?id:article.url);
}

function newsKeys(symbol,article) {
  const headline=article.headline.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  return [symbol+':headline:'+headline,articleEventKey(symbol,article)];
}

function verifiedOpeningGap(first,daily,historyStale,timing) {
  const day=timing.previousTradingDay, previous=daily?.bars?.at(-1);
  if (historyStale || typeof day!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !first || Date.parse(first.t)!==timing.session.start ||
      previous?.date!==day.replaceAll('-','') || !Number.isFinite(previous.c) || previous.c<=0 ||
      !Number.isFinite(first.o) || first.o<=0) return null;
  const move=(first.o-previous.c)/previous.c;
  if (!Number.isFinite(move)) return null;
  return {openAt:first.t,previousSessionDate:day,openingPrice:first.o,previousClose:previous.c,move};
}

export function buildDesktopCheck({now,timing,series,feed,positions={},seen=new Set(),scheduled=false,korean=false,calendar}) {
  const {slot,session,full,nextAt}=timing;
  const rows=[], facts=[], eventKeys=[];
  const symbols=series.map(({symbol,bars,daily,historyStale})=>{
    const regular=bars.filter(bar=>Date.parse(bar.t)>=session.start && Date.parse(bar.t)+halfHour<=slot);
    const last=regular.at(-1), previous=regular.at(-2), before=regular.at(-3);
    const fresh=!!last && Date.parse(last.t)+halfHour===slot;
    const priorClose=previous && Date.parse(previous.t)+halfHour===Date.parse(last.t) ? previous.c : null;
    const move=fresh && priorClose ? (last.c-priorClose)/priorClose : null;
    const quoteAt=fresh ? new Date(slot).toISOString() : null;
    const material=(feed?.items || []).filter(article=>materialNews(article,symbol,slot,korean));
    const articles=material.filter(article=>newsKeys(symbol,article).every(key=>!seen.has(key)));
    const readyNews=fresh ? articles.filter(article=>Date.parse(last.t)>=Date.parse(article.at)) : [];
    const news=readyNews[0];
    const atLeastShock=value=>Math.abs(value)>=0.04-1e-12;
    const openingGap=korean&&fresh?verifiedOpeningGap(regular[0],daily,historyStale,timing):null;
    let priceShock=fresh&&atLeastShock(move)?{at:quoteAt,move,anchorAt:previous.t,carried:false}:null;
    if (korean && !priceShock && fresh && priorClose && before &&
        Date.parse(before.t)+halfHour===Date.parse(previous.t)) {
      const priorMove=(previous.c-before.c)/before.c, sustained=(last.c-before.c)/before.c;
      if(atLeastShock(priorMove) && atLeastShock(sustained) && Math.sign(priorMove)===Math.sign(sustained)) {
        priceShock={at:new Date(Date.parse(previous.t)+halfHour).toISOString(),move:sustained,anchorAt:before.t,carried:true};
      }
    }
    if (!priceShock && openingGap && atLeastShock(openingGap.move)) {
      const firstClose=session.start+halfHour;
      const sustained=(last.c-openingGap.previousClose)/openingGap.previousClose;
      if (slot===firstClose || (slot===firstClose+halfHour &&
          atLeastShock(sustained)&&Math.sign(sustained)===Math.sign(openingGap.move))) {
        // Keep one event identity through a single retry, and prefer a new intraday shock.
        const carried=slot!==firstClose;
        priceShock={kind:'opening-gap',...openingGap,at:new Date(firstClose).toISOString(),carried,
          move:carried?sustained:openingGap.move};
      }
    }
    const priceKey=priceShock?symbol+':price:'+priceShock.at:null;
    const trigger=news?'news':priceKey && !seen.has(priceKey)?'price':null;
    const volume=fresh ? compareVolume(bars.filter(bar=>Date.parse(bar.t)<=Date.parse(last.t)),korean,calendar) : null;
    if (trigger) {
      eventKeys.push(...readyNews.flatMap(article=>newsKeys(symbol,article)));
      if (priceKey && !seen.has(priceKey)) eventKeys.push(priceKey);
    }
    rows.push({symbol,route:trigger?'urgent':'skip',currentBps:positions[symbol] ?? null,quoteAt,
      ...(trigger ? {trigger} : {}),...(news ? {
        newsAt:news.at,
        ...(korean?{newsTrigger:{key:articleEventKey(symbol,news),at:news.at,url:news.url}}:{}),
      } : {}),volume,
      reason:trigger==='price'?(priceShock.kind==='opening-gap'?'전 거래일 종가 대비 시초가 4% 이상 변동':
        priceShock.carried?'직전 급변이 다음 완결 봉에도 4% 이상 유지':'직전 정규장 봉 대비 4% 이상 변동'):trigger==='news'?'관련 주요 뉴스 후 정규장 봉 확인':
        articles.length?'뉴스 발표 이후 완결된 봉 대기':fresh?'시세 확인':'이번 슬롯의 완결된 시세 없음',
      sources:news ? readyNews.map(article=>({label:article.source,url:article.url,at:article.at})) : []});
    facts.push({symbol,group:korean?null:groupFor(symbol),fresh,move,
      ...(korean?{...(openingGap?{openingGap}:{}),...(priceShock?{priceShock}:{}),
        urgentPending:!trigger&&(material.length>0||!!priceShock)}:{}),volume,bars:regular.slice(-8),
      news:(feed?.items || []).filter(article=>article.symbols.includes(symbol))});
    return symbol;
  });
  const freshCount=facts.filter(item=>item.fresh).length;
  const urgent=rows.filter(row=>row.route==='urgent').map(row=>row.symbol);
  const mode=full && freshCount && feed ? 'full' : urgent.length ? 'urgent' :
    !feed || (slot>session.start && !freshCount) ? 'error' : 'data';
  const review=mode==='full' ? symbols : mode==='urgent' ? urgent : [];
  return {mode,review,eventKeys:[...new Set(eventKeys)],facts:korean?facts:facts.filter(item=>review.includes(item.symbol)),
    draft:{version:1,state:mode==='error'?'error':'complete',checkedAt:now.toISOString(),
      nextAt:scheduled?nextAt:null,rows}};
}

export function validateDesktopAllocation(rows,symbolCap=limits.symbolBps) {
  if (!rows.some(row=>Object.hasOwn(row,'targetBps') && row.targetBps!==row.currentBps)) return;
  const weights=rows.map(row=>({symbol:row.symbol,bps:Object.hasOwn(row,'targetBps')?row.targetBps:row.currentBps}));
  const groups=new Map();
  for (const {symbol,bps} of weights) {
    if (!Number.isInteger(bps) || bps<100 || bps>symbolCap) {
      throw Error('비중 변경 시 10종목 전체의 비중이 각각 1~'+(symbolCap/100)+'%여야 합니다.');
    }
    const group=groupFor(symbol);
    groups.set(group,(groups.get(group) || 0)+bps);
  }
  if (weights.length!==limits.positions || weights.reduce((sum,row)=>sum+row.bps,0)>limits.investedBps
    || [...groups.values()].some(bps=>bps>limits.groupBps)) {
    throw Error('비중 변경 시 보유 10종목, 현금 20% 이상, 그룹별 30% 이하를 확인하세요.');
  }
}
