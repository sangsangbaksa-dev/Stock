import {isUsEquity} from './us-equities.js';
import {jurySummary,runComparison,time} from './comparison.js';

import {krxSymbol,validateKrxTargets} from './krx-result.js';
import {normaliseKrxCoverage} from './krx-coverage.js';
import {krxBarMs} from './trade-case.js';
import {tradeHurdle} from './krx-hurdle.js';
import {canonicalIndustryCode,cleanIndustryLabel,groupKrxSectors} from './krx-industry.js';

const iso = value => Number.isFinite(time(value)) ? new Date(time(value)).toISOString() : null;
const str = (value,length=200) => typeof value==='string' ? value.trim().slice(0,length) : '';
const bps = value => Number.isInteger(value)&&value>=0&&value<=10000;
export function sourceUrl(value) {
  try {
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password ? url.href : '';
  } catch { return ''; }
}
export function koreanDesktopState(input) {
  const korean=input?.market==='KRX'||(input?.market==null&&Array.isArray(input?.rows)&&input.rows.length&&
    input.rows.every(row=>krxSymbol(row?.symbol)));
  if(!korean) throw Error('한국 주식(KRX) 결과 파일만 불러올 수 있습니다.');
  return desktopState(input);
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
    if (!korean && verdict?.action==='buy' && !isUsEquity(symbol)) throw Error('등록된 현물 주식만 확대할 수 있습니다.');
    const volume=row.volume;
    const volumeRatio=typeof volume?.scope==='string' && /^\d\d:\d\d$/.test(volume.slot)
      && Number.isInteger(volume.samples) && volume.samples>=3 && Number.isFinite(volume.percent)
      ? {scope:str(volume.scope,80),slot:volume.slot,samples:volume.samples,percent:volume.percent} : null;
    return {symbol,name:str(row.name,60),route:row.route,currentBps,targetBps,quoteAt,newsAt,waiting,verdict,
      legacyRiskTarget:korean && row.route==='urgent' && verdict!==null && row.riskReview?.targetBps===undefined,
      jury:jurySummary(row.votes),volume:volumeRatio,
      hurdle:verdict?tradeHurdle(row.tradeCase):null,
      ...(korean?{sector:cleanIndustryLabel(row.sector),sectorCode:canonicalIndustryCode(row.sectorCode),
        sectorSource:row.sectorSource==='KRX KIND'?'KRX KIND':null}:{}),
      note:waiting?'뉴스 발표 이후 시세 확인 대기':str(row.reason),
      invalidate:str(row.invalidate),
      sources:(Array.isArray(row.sources)?row.sources:[]).slice(0,5)
        .map(item=>({source:str(item?.label,90),url:sourceUrl(item?.url),at:iso(item?.at)})).filter(item=>item.source||item.url),
      arguments:(Array.isArray(row.arguments)?row.arguments:[]).slice(0,5)
        .map(item=>({role:str(item?.side,60),note:str(item?.note)})).filter(item=>item.note)};
  });
  if (routing.filter(row=>row.route==='debate').length>5) throw Error('일반 토론은 최대 5종목입니다.');
  if (korean && input.observationOnly===true && input.rows.some(row=>Object.hasOwn(row,'targetBps') ||
      row.route==='debate' || row.votes?.length)) throw Error('자동 관찰에는 비중 변경이나 배심 기록을 넣을 수 없습니다.');
  if (korean) validateKrxTargets(input.rows,input.checkedAt,input.state,input.reviewPolicy,{allowUnverifiedObservation:input.observationOnly===true});
  if (input.comparison?.frames?.some?.(frame=>Number.isFinite(time(frame?.decidedAt)) && time(frame.decidedAt)>time(checkedAt))) {
    throw Error('점검 이후 판정은 비교 기록에 사용할 수 없습니다.');
  }
  const groups=korean?groupKrxSectors(routing):[];
  const sectors=korean?new Map(routing.map((r,i)=>[r.symbol,groups[i]]).filter(([,group])=>group)):undefined;
  const comparison=input.comparison ? runComparison(input.comparison,[...seen],korean,sectors) : null;
  if (comparison) {
    // A KRX frame may create fills without producing a closing valuation. Compare
    // the end of the last validated, chronologically ordered bar, not the last mark.
    const evidenceEnd=korean?time(input.comparison.frames.at(-1).at)+krxBarMs:time(comparison.asOf);
    if (evidenceEnd>time(checkedAt)) throw Error('점검 이후 가격을 비교 기록에 사용할 수 없습니다.');
  }
  const coverage=korean?normaliseKrxCoverage(input.coverage,input.rows,input.checkedAt):null;
  const decision=routing.some(row=>row.verdict)?'watch':'hold';
  const success=input.state==='complete'?checkedAt:iso(input.lastSuccessAt);
  const change=input.lastChange;
  const lastChange=seen.has(change?.symbol) && bps(change.currentBps) && bps(change.targetBps)
    && time(change.at)<=time(checkedAt) ? {symbol:change.symbol,currentBps:change.currentBps,targetBps:change.targetBps,
      note:str(change.note),at:iso(change.at)} : null;
  const usage=input.usage;
  const percent = value=>Number.isFinite(value)&&value>=0&&value<=100 ? value : null;
  const desktopUsage=iso(usage?.checkedAt) && time(usage.checkedAt)<=time(checkedAt)
    ? {checkedAt:iso(usage.checkedAt),sessionPct:percent(usage.sessionPct),weeklyPct:percent(usage.weeklyPct),fableWeeklyPct:percent(usage.fableWeeklyPct)} : null;
  return {
    market:korean?'KRX':'US',...(input.demo===true?{demo:true}:{}),observationOnly:korean&&input.observationOnly===true,
    ruleBased:korean&&input.observationOnly===true&&input.engine==='local-rules',usage:desktopUsage,mode:'desktop',check:{state:input.state,checkedAt},nextAt:iso(input.nextAt),comparison,
    snapshot:{lastSuccessAt:success,lastChange,decision,publication:{at:checkedAt,routing,coverage,news:[]}}
  };
}
