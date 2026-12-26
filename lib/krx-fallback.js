import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {desktopState} from '../public/desktop.js';
import {normaliseKrxCoverage} from '../public/krx-coverage.js';
import {krxSymbol} from '../public/krx-result.js';
import {krxReviewPolicy,krxBarMs,validKrxCost} from '../public/trade-case.js';
import {planKrxPortfolio} from '../public/krx-sweep.js';
import {krxPaperTime} from '../public/krx-paper-execution.js';
import {canonicalIndustryCode,cleanIndustryLabel,groupKrxSectors} from '../public/krx-industry.js';

const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const percentage=bps=>Number.isInteger(bps)&&bps>=0&&bps<=10000;
const hasFresh=(stamp,now)=>{
  const age=now-krxPaperTime(stamp);
  return age>=0&&age<krxBarMs;
};

export function buildRuleObservation(packet,{now=new Date(),cause='Claude 없이 시세와 위험만 확인',symbols}={}) {
  const draft=packet?.draft, time=krxPaperTime(draft?.checkedAt);
  if (draft?.market!=='KRX' || draft.reviewPolicy!==krxReviewPolicy || !Number.isFinite(time) ||
      time>now.getTime() || !Array.isArray(draft.rows) || !draft.rows.length) throw Error('한국장 원본 점검 파일이 필요합니다.');
  const scoped=symbols!==undefined;
  if(scoped && (!Array.isArray(symbols)||symbols.length<1||new Set(symbols).size!==symbols.length||
      symbols.some(symbol=>!krxSymbol(symbol)))) throw Error('규칙 관찰 종목 범위를 확인하세요.');
  const included=scoped?new Set(symbols):null;
  const selectedRows=included?draft.rows.filter(row=>included.has(row.symbol)):draft.rows;
  if(scoped && selectedRows.length!==included.size) throw Error('점검 파일에 규칙 관찰 종목 자료가 없습니다.');
  const active=draft.state==='complete' && hasFresh(draft.checkedAt,now);
  const daily=new Map((packet.daily||[]).map(item=>[item.symbol,item.sessions]));
  const issue=new Set((packet.issues||[]).map(item=>item.symbol));
  const counts={fresh:0,urgent:0,missingQuote:0,missingIndustry:0,missingCost:0,missingHistory:0,feedIssue:0};
  const alerts=[], exposureBySector=new Map();
  // Keep the whole roster in the alias graph, including zero-weight rows that connect official labels.
  const groupKeys=groupKrxSectors(draft.rows), sectorGroups=new Map(draft.rows.map((row,i)=>[row,groupKeys[i]]));
  let holdings=0,invested=0,known=true;
  const rows=selectedRows.map(row=>{
    const current=percentage(row.currentBps)?row.currentBps:null;
    const sector=cleanIndustryLabel(row.sector)||'', sectorSource=row.sectorSource==='KRX KIND'?'KRX KIND':null;
    const sectorCode=sectorSource?canonicalIndustryCode(row.sectorCode):null, key=sectorGroups.get(row);
    const held=current>0;
    if (current===null) known=false;
    if (held) {
      holdings++; invested+=current;
      if (!key) alerts.push({code:'held-without-sector',symbol:row.symbol});
      if (current>3000) alerts.push({code:'symbol-cap',symbol:row.symbol});
      if (key) {
        const item=exposureBySector.get(key)||{industry:sector||'업종 코드 '+sectorCode,bps:0};
        if(sector&&item.industry.startsWith('업종 코드 '))item.industry=sector;
        item.bps+=current; exposureBySector.set(key,item);
      }
    }
    const fresh=active && hasFresh(row.quoteAt,now) && krxPaperTime(row.quoteAt)<=time;
    const newsTime=krxPaperTime(row.newsAt);
    const safeSignal=row.route==='urgent' && fresh && (
      (row.trigger==='price' && !row.newsAt) || (row.trigger==='news' && krxPaperTime(row.quoteAt)>newsTime && krxPaperTime(row.quoteAt)-newsTime<=5400000)
    );
    if (fresh) counts.fresh++;
    else {counts.missingQuote++; if(held) alerts.push({code:'held-without-fresh-quote',symbol:row.symbol});}
    if (safeSignal) counts.urgent++;
    const missing=[];
    if (!key) {counts.missingIndustry++; missing.push('업종 미확인');}
    if (!validKrxCost(packet.roundTripCostBps?.[row.symbol])) {counts.missingCost++; missing.push('왕복 비용 미확인');}
    if (!(daily.get(row.symbol)>=20)) {counts.missingHistory++; missing.push('완료 일봉 부족');}
    const entryBlock=packet.entryEligibility?.[row.symbol]?.block;
    if (typeof entryBlock==='string'&&entryBlock) missing.push('모의 편입·확대 제외: '+text(entryBlock,60));
    if (issue.has(row.symbol)) {counts.feedIssue++; missing.push('자료 검증 보류');}
    const headline=!fresh?'이번 시점의 최신 완료 시세 없음':safeSignal?'확인된 긴급 신호 · 사람 검토 필요':'완료 시세 확인';
    return {symbol:row.symbol,name:text(row.name,60),sector,listingMarket:row.listingMarket,
      sectorCode,sectorSource,route:safeSignal?'urgent':'skip',currentBps:current,
      quoteAt:fresh?row.quoteAt:null,...(safeSignal?{trigger:row.trigger,newsAt:row.newsAt}:{}),
      reason:[headline,...missing].join(' · ')};
  });
  let portfolio;
  if(scoped) {
    portfolio={scope:'unanswered-model-symbols'};
  } else {
    if (holdings>10) alerts.push({code:'holding-count'});
    if (invested>8000) alerts.push({code:'cash-floor'});
    if (!known) alerts.push({code:'holdings-unverified'});
    const sectors=[...exposureBySector.values()].sort((a,b)=>b.bps-a.bps||a.industry.localeCompare(b.industry));
    for (const item of sectors) if (item.bps>3000) alerts.push({code:'industry-cap',industry:item.industry});
    const {sweep}=planKrxPortfolio(packet,now);
    // Keep independent verified/unverified holding alerts for a normal whole-book rules run.
    const bySymbol=new Map(rows.map(row=>[row.symbol,row]));
    const holdingAlerts={source:sweep.source,verifiedUrgent:[],unverified:[]};
    for (const position of sweep.positions) {
      const {symbol,state,reason}=position;
      const row=bySymbol.get(symbol);
      if (state==='unverified') holdingAlerts.unverified.push({symbol,reason});
      else if (position.route==='urgent'&&row?.route==='urgent') {
        holdingAlerts.verifiedUrgent.push({symbol,trigger:row.trigger});
      }
    }
    portfolio={holdingAlerts,portfolioSweep:sweep,holdings:known?holdings:null,observedHoldings:holdings,
      cashBps:known&&invested<=10000?10000-invested:null,sectors};
  }
  // A current packet can contain marks older than the packet itself. Preserve any
  // facts still current, but a scoped repair is not complete without every price.
  const complete=active&&(!scoped||counts.fresh===included.size);
  const result={
    version:1,market:'KRX',reviewPolicy:krxReviewPolicy,checkedAt:draft.checkedAt,nextAt:null,
    state:complete?'complete':'error',observationOnly:true,engine:'local-rules',rows,
    ...(!scoped&&active&&counts.fresh===draft.coverage?.fresh&&normaliseKrxCoverage(draft.coverage,draft.rows,draft.checkedAt)?{coverage:draft.coverage}:{}),
    ruleReport:{generatedAt:now.toISOString(),cause:text(cause,200),mode:complete?'observe':'stale',counts,alerts,...portfolio}
  };
  desktopState(result);
  return result;
}

export async function saveRuleObservation(packetFile,options) {
  const result=buildRuleObservation(JSON.parse(await readFile(packetFile,'utf8')),options);
  const file=packetFile.replace(/(?:\.json)?$/,result.ruleReport.scope?'.unanswered.rules.json':'.rules.json');
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(tmp,JSON.stringify(result,null,2)+'\n',{mode:0o600});
    await rename(tmp,file);
  } finally {await rm(tmp,{force:true});}
  const {mode,counts,alerts,holdingAlerts,cashBps,holdings,scope}=result.ruleReport;
  return {file,mode,counts,alerts,...(scope?{scope}:{holdingAlerts,cashBps,holdings})};
}
