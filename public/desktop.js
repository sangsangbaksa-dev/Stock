import {jurySummary,runComparison,time} from './comparison.js';

import {normaliseKrxCoverage} from './krx-coverage.js';
import {krxBudgetCaps,krxBudgetId} from './krx-budget.js';
import {priceOrigin} from './trade-case.js';
import {hasRiskReview,krxSymbol,validateKrxTargets} from './krx-result.js';

const iso = value => Number.isFinite(time(value)) ? new Date(time(value)).toISOString() : null;
const str = (value,length=200) => typeof value==='string' ? value.trim().slice(0,length) : '';
const bps = value => Number.isInteger(value)&&value>=0&&value<=10000;
export function sourceUrl(value) {
  try {
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password ? url.href : '';
  } catch { return ''; }
}
export function desktopState(input) {
  const checkedAt=iso(input?.checkedAt);
  const korean=input?.market==='KRX' || (!input?.market && input?.rows?.length>0 && Array.isArray(input.rows) && input.rows.every(row=>krxSymbol(row?.symbol)));
  if (input?.market!=null && !['KRX','US'].includes(input.market)) throw Error('시장 코드 오류');
  if(input?.version!==1 || !checkedAt || !['complete','error'].includes(input.state)
    || !Array.isArray(input.rows) || (korean ? input.rows.length<1 || input.rows.length>20 : input.rows.length!==10)) throw Error('형식 번호, 점검 시각 및 종목 수를 확인하세요.');
  const seen=new Set();
  const routing=input.rows.map(row=>{
    const symbol=row?.symbol;
    if (!(korean ? krxSymbol(symbol) : typeof symbol==='string' && /^[A-Z][A-Z.]{0,7}$/.test(symbol))||seen.has(symbol)||!['debate','urgent','skip'].includes(row.route)) {
      throw Error('중복 없는 종목 코드와 토론 구분이 필요합니다.');
    }
    seen.add(symbol);
    const quoteAt=iso(row.quoteAt);
    const newsAt=iso(row.newsAt);
    const waiting = !!quoteAt && time(quoteAt)>time(checkedAt) || row.route==='urgent'
      && (!quoteAt || (row.newsAt!=null && (!newsAt || time(quoteAt)<=time(newsAt))) || (!newsAt && row.trigger!=='price'));
    const currentBps=bps(row.currentBps)?row.currentBps:null;
    const hasTarget=input.state==='complete'&& !waiting && bps(row.targetBps);
    const targetBps=hasTarget?row.targetBps:currentBps;
    const verdict = hasTarget && currentBps!==null && targetBps!==currentBps
      ? {action:targetBps>currentBps?'buy':'sell',bps:targetBps,note:str(row.reason),invalidate:str(row.invalidate)} : null;
    const volume=row.volume;
    const volumeRatio=typeof volume?.scope==='string' && /^\d\d:\d\d$/.test(volume.slot)
      && Number.isInteger(volume.samples) && volume.samples>=3 && Number.isFinite(volume.percent)
      ? {scope:str(volume.scope,80),slot:volume.slot,samples:volume.samples,percent:volume.percent} : null;
    return {symbol,name:str(row.name,60),route:row.route,trigger:row.trigger,currentBps,targetBps,quoteAt,newsAt,waiting,verdict,
      jury:jurySummary(row.votes),volume:volumeRatio,
      note:waiting?'뉴스 발표 이후 시세 확인 대기':str(row.reason),
      invalidate:str(row.invalidate),
      sources:(Array.isArray(row.sources)?row.sources:[]).slice(0,5)
        .map(item=>({source:str(item?.label,90),url:sourceUrl(item?.url),at:iso(item?.at)})).filter(item=>item.source||item.url),
      arguments:(Array.isArray(row.arguments)?row.arguments:[]).slice(0,5)
        .map(item=>({role:str(item?.side,60),note:str(item?.note)})).filter(item=>item.note)};
  });
  const currentBudget=korean && input.budgetPolicy===krxBudgetId;
  const debateLimit=currentBudget?krxBudgetCaps.maxDebates:5;
  if (routing.filter(row=>row.route==='debate').length>debateLimit) throw Error('일반 토론은 최대 '+debateLimit+'종목입니다.');
  if (currentBudget && input.rows.some(row=>row.route==='urgent' && row.targetBps!=null && row.targetBps!==row.currentBps &&
      !hasRiskReview(row,priceOrigin(row.symbol)))) throw Error('긴급 비중 변경의 독립 위험 검토 기록을 확인하세요.');
  if (korean && input.observationOnly===true && input.rows.some(row=>Object.hasOwn(row,'targetBps') ||
      row.route==='debate' || row.votes?.length)) throw Error('자동 관찰에는 비중 변경이나 배심 기록을 넣을 수 없습니다.');
  if (korean) validateKrxTargets(input.rows,input.checkedAt,input.state,input.reviewPolicy);
  if (input.comparison?.frames?.some?.(frame=>Number.isFinite(time(frame?.decidedAt)) && time(frame.decidedAt)>time(checkedAt))) {
    throw Error('점검 이후 판정은 비교 기록에 사용할 수 없습니다.');
  }
  const comparison=input.comparison ? runComparison(input.comparison,[...seen],korean) : null;
  if (comparison && time(comparison.asOf)>time(checkedAt)) throw Error('점검 이후 가격을 비교 기록에 사용할 수 없습니다.');
  const coverage=korean?normaliseKrxCoverage(input.coverage,input.rows,input.checkedAt):null;
  if (currentBudget && !coverage) throw Error('점검의 모집단·조회·최신 봉 수를 확인하세요.');
  const observationOnly=korean && input.observationOnly===true;
  const decision=input.state==='error' || observationOnly ? null : routing.some(row=>row.verdict)?'watch':'hold';
  const previousSuccess=time(input.lastSuccessAt)<=time(checkedAt)?iso(input.lastSuccessAt):null;
  const success=decision ? checkedAt : previousSuccess;
  const change=input.lastChange;
  const validSymbol=korean?krxSymbol(change?.symbol):seen.has(change?.symbol);
  const lastChange=validSymbol && bps(change.currentBps) && bps(change.targetBps) && change.currentBps!==change.targetBps
    && time(change.at)<=time(checkedAt) ? {symbol:change.symbol,currentBps:change.currentBps,targetBps:change.targetBps,
      note:str(change.note),at:iso(change.at)} : null;
  const news=new Map();
  for (const row of routing) {
    for (const source of row.sources) {
      if (!source.url || !source.at || time(source.at)>time(checkedAt)) continue;
      const article=news.get(source.url) ?? {...source,symbols:[]};
      if (!article.symbols.includes(row.symbol)) article.symbols.push(row.symbol);
      news.set(source.url,article);
    }
  }
  const usage=input.usage;
  const percent = value=>Number.isFinite(value)&&value>=0&&value<=100 ? value : null;
  const desktopUsage=iso(usage?.checkedAt) && time(usage.checkedAt)<=time(checkedAt)
    ? {checkedAt:iso(usage.checkedAt),sessionPct:percent(usage.sessionPct),weeklyPct:percent(usage.weeklyPct),fableWeeklyPct:percent(usage.fableWeeklyPct)} : null;
  return {
    market:korean?'KRX':'US',observationOnly,usage:desktopUsage,mode:'desktop',check:{state:input.state,checkedAt},nextAt:iso(input.nextAt),comparison,
    snapshot:{lastSuccessAt:success,lastChange,decision,publication:{at:checkedAt,routing,coverage,news:[...news.values()].sort((a,b)=>b.at.localeCompare(a.at))}}
  };
}
