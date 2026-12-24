import {mkdir,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {basename,join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {candidateRotation,fetchUniverse,krxEntryPolicy,markets,seoulDay,selectCoverage} from '../lib/krx-universe.js';
import {krxSessionBounds,krxSessionWindow,loadStock,sessionTiming,ordinarySlots,verifyStockHistory} from '../lib/krx-feed.js';
import {buildDesktopCheck} from '../lib/desktop-check.js';
import {loadKrxIndependentEvidence} from '../lib/krx-manual-proof.js';
import {krxSymbol} from '../public/krx-result.js';
import {krxBarMs,krxReviewPolicy,priceOrigin,validKrxCost} from '../public/trade-case.js';
import {krxBudgetId,observedUsage} from '../public/krx-budget.js';
import {paperBasket} from '../lib/krx-basket.js';
import {loadPriorHypotheses} from '../lib/krx-hypothesis.js';
import {downsideScenarios} from '../lib/krx-downside-scenarios.js';
import {fetchKindIndustries,listingIndustry} from '../lib/krx-industries.js';
import {claimedKrxSignals,readKrxBudgetStatus} from '../lib/krx-budget-store.js';
import {krxCoverage} from '../lib/krx-coverage.js';
import {buildSearchUniverse} from '../lib/krx-market-catalog.js';
import {hasKrxFeedAccess,krxFeedAccessNotice} from '../lib/krx-feed-access.js';
import {krxCalendarNotices,nextKrxTradingDay,readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {krxCliMessage,readKrxJson} from '../lib/krx-cli-message.js';
import {krxCapRanks,krxSeasonPacket} from '../public/krx-season.js';
import {acquireKrxScanLock,acquireKrxUsageLock} from '../lib/krx-scan-lock.js';
import {loadKrxDilutionStates,loadKrxDilutionWatch,saveKrxShareSnapshot} from '../lib/krx-share-history.js';
import {krxPortfolioBaseline,planKrxPortfolio,validKrxPositions} from '../public/krx-sweep.js';

const root=resolve(process.env.MARKET_DESK_DIR || '.market-desk','kr');
async function optional(name,fallback) {
  try { return await readKrxJson(join(root,name)); } catch(e) { if(e.code==='ENOENT') return fallback; throw e; }
}
async function save(file,value,{pin=false}={}) {
  const tmp=file+'.'+randomUUID()+'.tmp',bytes=Buffer.from(JSON.stringify(value)+'\n','utf8');
  try {
    await writeFile(tmp,bytes,{mode:0o600});
    await rename(tmp,file);
    return pin?createHash('sha256').update(bytes).digest('hex'):undefined;
  } finally { await rm(tmp,{force:true}); }
}
function closedReason(now,calendar) {
  const day=seoulDay(now),bounds=krxSessionBounds(day,calendar);
  if(bounds)return +now>=bounds.start&&+now<bounds.start+krxBarMs?'첫 30분봉이 끝나기 전':'정규장 시간이 아님';
  return [0,6].includes(new Date(day+'T00:00:00Z').getUTCDay())?'주말':'휴장일';
}
function positionsHelp(positions) {
  const wrong=positions&&typeof positions==='object'&&!Array.isArray(positions)?Object.keys(positions).find(symbol=>!krxSymbol(symbol)):undefined;
  return 'positions.json 보유 비중 오류. '+(wrong!==undefined?'"'+wrong+'"은 종목코드가 아니에요. 005930처럼 앞의 0까지 6자리로 적으세요.':
    '{"005930":800}처럼 종목별 비중을 bp 정수로(8%는 800), 합계 10000 이하·보유 10종목 이하로 적으세요.');
}
async function scan() {
  const now=new Date();
  const [op='check',...rest]=process.argv.slice(2);
  if (!['check','universe','usage','sectors','budget'].includes(op) || (op!=='usage' && rest.length)) throw Error('사용법: npm run kr:universe, npm run kr:sectors, npm run kr:budget 또는 npm run kr:check');
  await mkdir(root,{recursive:true,mode:0o700});
  const usageFile=seoulDay(now)+'-usage.json';
  if (op==='usage') {
    if (rest.length<2 || rest.length>3 || rest.some(s=>!/^\d+(?:\.\d+)?$/.test(s) || Number(s)>100)) throw Error('사용률은 % 없이 0~100 숫자만 적으세요. 예: npm run kr:usage -- '+
      (rest.length>=2&&rest.length<=3&&rest.every(s=>/^\d+(?:\.\d+)?%$/.test(s))?rest.map(s=>s.slice(0,-1)).join(' '):'42 31 12')+' (세션 주간 Fable주간)');
    const release=await acquireKrxUsageLock(root);
    if(!release)throw Error('다른 프로세스가 사용률을 기록 중입니다.');
    try {
      const previous=await optional(usageFile,null);
      const [sessionPct,weeklyPct,fableWeeklyPct]=rest.map(Number);
      const observedBps=observedUsage(previous,weeklyPct);
      const usage={checkedAt:now.toISOString(),sessionPct,weeklyPct,fableWeeklyPct:fableWeeklyPct??null,
        observedBps,usedToday:observedBps/100};
      await save(join(root,usageFile),usage);
      return {mode:'usage',...usage,budget:await readKrxBudgetStatus(root,now)};
    } finally { release(); }
  }
  if (op==='budget') return readKrxBudgetStatus(root,now);
  if (op==='sectors') {
    const official=await fetchKindIndustries();
    const file=join(root,'kind-industries.json');
    await save(file,official);
    return {mode:'sectors',counts:official.counts,checkedAt:official.checkedAt,file};
  }
  const loadUniverse=async()=>{
    const {dates,listings}=await fetchUniverse();
    const universeCapturedAt=new Date().toISOString();
    const counts=Object.fromEntries(markets.map(m=>[m,listings.filter(row=>row.market===m).length]));
    const file=join(root,'universe.json');
    await save(file,{source:'한국투자증권 종목 마스터',dates,counts,listings});
    // 희석 차단용 상장주식수 기록. 실패해도 목록 확인은 계속하고, 차단 판단은 기록이 있는 만큼만 한다.
    await saveKrxShareSnapshot(root,dates,listings).catch(()=>null);
    return {dates,listings,universeCapturedAt,counts,file};
  };
  if(op==='universe'){
    const {dates,listings,counts,file}=await loadUniverse();
    const {scope,referenceListings}=buildSearchUniverse({dates,listings},process.env.MARKET_DESK_KOTC_CATALOG_JSON,now);
    const catalogFile=join(root,'market-catalog.json');
    await save(catalogFile,{scope,referenceListings});
    return {mode:'universe',dates,counts,total:listings.length,scope,
      referenceCount:referenceListings.length,file,catalogFile};
  }
  const calendar=await readKrxOperatingCalendar(root);
  const session=krxSessionWindow(now,calendar);
  if(!session)return {mode:'closed',nextAt:null,reason:closedReason(now,calendar),nextTradingDay:nextKrxTradingDay(now,calendar)};
  const nextModelSlotAt=session.slot+krxBarMs<session.end
    ? new Date(session.slot+krxBarMs).toISOString():null;
  const folder=join(root,session.day),slotFile=join(folder,new Date(session.slot).toISOString().slice(11,16).replace(':','')+'Z.json');
  await mkdir(folder,{recursive:true,mode:0o700});
  const release=await acquireKrxScanLock(folder);
  if(!release)return {mode:'busy',nextModelSlotAt};
  try {
    // Resume an atomically saved packet even if the quote or universe provider
    // has become unavailable in the meantime. Recovery revalidates its contents.
    const entries=await readdir(folder);
    if(entries.includes(basename(slotFile)))return {mode:'duplicate',file:slotFile,nextModelSlotAt};
    if(!await hasKrxFeedAccess(root,now))return {mode:'feed-blocked',reason:(await krxFeedAccessNotice(root,now))?.message??null,nextModelSlotAt};
    const timing=await sessionTiming(now,calendar);
    const {dates,listings,counts,universeCapturedAt}=await loadUniverse();
    if (Object.values(dates).some(date=>date!==timing.day)) throw Error('연결된 국내 상장주 목록의 거래일이 모두 오늘이어야 합니다.');
    const seen=await claimedKrxSignals(root,timing.day);
    const savedPositions=await optional('positions.json',undefined);
    if (savedPositions!==undefined&&!validKrxPositions(savedPositions)) throw Error(positionsHelp(savedPositions));
    const positions=savedPositions??null, sectors=await optional('sectors.json',{});
    let industries=await optional('kind-industries.json',null), industryIssue=null;
    if (industries?.day!==timing.day) {
      try {
        // Concurrent data scans are already serialized by the day lock.
        industries=await fetchKindIndustries();
        await save(join(root,'kind-industries.json'),industries);
      } catch(error) {
        industryIssue=error.message;
        const age=now-Date.parse(industries?.checkedAt);
        if (!(age>=0 && age<=7*86400000)) industries=null;
      }
    }
    const rotation=candidateRotation(timing);
    const coverage=selectCoverage(listings,positions,rotation);
    if (!coverage.length) return {mode:'data',counts,review:[],nextModelSlotAt};
    const series=[];
    for (let i=0;i<coverage.length;i+=2) {
      series.push(...await Promise.all(coverage.slice(i,i+2).map(async row=>verifyStockHistory(await loadStock(row,timing),timing.previousTradingDay))));
    }
    const weights=Object.fromEntries(coverage.map(({symbol})=>[symbol,positions===null?null:positions[symbol]??0]));
    const packet=buildDesktopCheck({now,timing,series,feed:{items:series.flatMap(r=>r.news)},positions:weights,seen,korean:true});
    const usage=await optional(usageFile,null);
    if (usage) packet.draft.usage=usage;
    packet.budgetPolicy=krxBudgetId;
    packet.reviewWindow=timing.reviewWindow;
    packet.budget=await readKrxBudgetStatus(root,now);
    packet.remainingOrdinaryWindows=ordinarySlots(timing.session.start,timing.session.end).filter(slot=>slot>timing.slot).length;
    packet.daily=series.map(r=>r.daily).filter(Boolean);
    packet.historyQuality={previousTradingDay:timing.previousTradingDay,stale:series.filter(r=>r.historyStale).length};
    packet.issues=series.filter(r=>r.issue).map(({symbol,issue})=>({symbol,issue}));
    packet.universe={dates,counts,total:listings.length};
    packet.entryEligibility=Object.fromEntries(coverage.map(({symbol,market,group,entryBlock})=>
      [symbol,{policy:krxEntryPolicy,market,group,day:dates[market],block:entryBlock}]));
    packet.reviewPolicy=krxReviewPolicy;
    packet.draft.reviewPolicy=krxReviewPolicy;
    const costs=await optional('costs.json',{});
    if (!costs || typeof costs!=='object' || Array.isArray(costs) ||
        Object.entries(costs).some(([key,value])=>(key!=='default' && !krxSymbol(key)) || !validKrxCost(value))) {
      throw Error('costs.json의 종목별 왕복 비용은 정수 1~1000bp로 설정하세요.');
    }
    packet.roundTripCostBps=Object.fromEntries(coverage.map(({symbol})=>[symbol,costs[symbol]??costs.default??null]));
    packet.priceEvidenceIds=Object.fromEntries(packet.facts.filter(f=>f.fresh).map(f=>[f.symbol,priceOrigin(f.symbol)]));
    packet.independentEvidence=await loadKrxIndependentEvidence(root,packet.draft.rows,packet.draft.checkedAt);
    packet.draft.market='KRX';
    packet.draft.rows.forEach((row,i)=>Object.assign(row,{name:coverage[i].name,listingMarket:coverage[i].market,
      ...listingIndustry(coverage[i],sectors,industries)}));
    packet.draft.coverage=krxCoverage(listings,packet.draft.rows,series);
    packet.sectorCoverage={checkedAt:industries?.checkedAt??null,issue:industryIssue,
      matched:packet.draft.rows.filter(row=>row.sectorSource==='KRX KIND').length,
      manual:packet.draft.rows.filter(row=>row.sectorSource==='사용자 지정').length,
      unmapped:packet.draft.rows.filter(row=>!row.sector).length};
    // 최근 120거래일 신주 상장이나 희석 공시가 확인된 종목은 kr:validate가 확대를 거부한다.
    packet.dilution=await loadKrxDilutionStates(root,timing.day,coverage.map(({symbol})=>symbol))
      .catch(()=>Object.fromEntries(coverage.map(({symbol})=>[symbol,{status:'unknown',reason:'기록 읽기 실패'}])));
    // 공시 기록이 빈 날은 희석 차단이 볼 수 없는 날이다. 화면과 계획에 범위를 그대로 보여 준다.
    packet.dilutionWatch=await loadKrxDilutionWatch(root,timing.day).catch(()=>({status:'unknown'}));
    packet.marketCapEok=Object.fromEntries(coverage.map(({symbol,marketCapEok})=>[symbol,Number.isFinite(marketCapEok)?marketCapEok:null]));
    // 연말 배당락 뒤 소형주 반등 창(docs/krx-season-edge.md). 창 밖이면 남기지 않는다. 검토 맥락일 뿐 승인이 아니다.
    const season=krxSeasonPacket(timing.day,{closed:calendar,ranks:krxCapRanks(listings),symbols:coverage.map(({symbol})=>symbol)});
    if (season) packet.season=season;
    packet.paperBasket=paperBasket(packet);
    if (packet.paperBasket.holdings.length) packet.paperReplaySnapshot={
      observedAt:new Date().toISOString(),universeAsOf:universeCapturedAt,
      holdings:packet.paperBasket.holdings.map(({symbol,sector,paperBps})=>({symbol,sector,paperBps}))
    };
    // Keep failed slots retryable. Atomic rename publishes a complete packet only.
    if (packet.mode==='error') throw Error('현재 슬롯의 완결 시세를 확인하지 못했습니다.');
    if (timing.slot===timing.session.end) packet.mode='data';
    packet.portfolioBaseline=krxPortfolioBaseline(positions,packet.paperBasket);
    // Hypothetical stress display, never a trade or routing signal.
    const scenario=await optional('risk-scenario.json',null).catch(()=>({}));
    const scenarioRoster=packet.portfolioBaseline.source==='configured'&&
      packet.portfolioBaseline.symbols.every(symbol=>packet.draft.rows.some(row=>row.symbol===symbol&&row.currentBps>0));
    packet.downsideScenarios=scenarioRoster?
      downsideScenarios(packet.draft.rows,{capitalKrw:scenario===null?50_000_000:scenario?.paperCapitalKrw}):null;
    packet.routePlan=planKrxPortfolio(packet,now);
    packet.review=[...packet.routePlan.urgent,...packet.routePlan.ordinary];
    if (!packet.review.length) packet.mode='data';
    try {packet.priorHypotheses=await loadPriorHypotheses(root,packet,now);}
    catch {packet.priorHypotheses={};packet.hypothesisHistoryNote='이전 자동 관찰 기록을 확인하지 못했습니다.';}
    const packetSha256=await save(slotFile,packet,{pin:['full','urgent'].includes(packet.mode)});
    return {mode:packet.mode,file:slotFile,...(packetSha256?{packetSha256}:{}),total:listings.length,review:packet.review,routePlan:packet.routePlan,issues:packet.issues,usage:usage??null,budget:packet.budget,coverage:packet.draft.coverage,sectorCoverage:packet.sectorCoverage,downsideScenarios:packet.downsideScenarios,reviewWindow:packet.reviewWindow,remainingOrdinaryWindows:packet.remainingOrdinaryWindows,historyQuality:packet.historyQuality,basketSummary:{
      holdings:packet.paperBasket.holdings.length,cashBps:packet.paperBasket.cashBps,...packet.paperBasket.capacity
    },nextAt:null,nextModelSlotAt};
  } finally { release(); }
}
// 휴장·특별 개장처럼 사람이 확인할 일정은 시세 점검 결과와 오류 양쪽에 함께 남긴다.
const withNotices=async value=>{
  if((process.argv[2]??'check')!=='check')return JSON.stringify(value);
  const list=await krxCalendarNotices(root).catch(()=>[]),access=await krxFeedAccessNotice(root).catch(()=>null);
  if(value.mode!=='feed-blocked'&&['ending','expired'].includes(access?.state))list.push(access.message);
  return JSON.stringify(list.length?{...value,notices:list}:value);
};
try { console.log(await withNotices(await scan())); }
catch(e) { console.error(await withNotices({mode:'error',message:krxCliMessage(e)})); process.exitCode=1; }
