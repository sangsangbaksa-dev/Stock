// Recheck local claim-scoped paper decisions. A packet digest binds the scanner bytes
// to a claim. It cannot authenticate the local files or authorize a broker order.
import {lstat,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {assertFreshDecision} from './decision-audit.js';
import {articleEventKey,buildDesktopCheck} from './desktop-check.js';
import {decodeKrxAutoBytes,krxAutoPacketLimit,krxAutoReceiptLimit,readKrxAutoBytes} from './krx-auto-file.js';
import {checkKrxBudgetClaim,urgentStartWindowMs} from './krx-budget-store.js';
import {krxSessionBounds,krxSessionWindow,ordinarySlots} from './krx-feed.js';
import {checkKrxScaleApprovals,validateKrxIndependentBasis} from './krx-manual-proof.js';
import {hasObservationFields,parseKisJson,readKisCalendar} from './krx-kis-input.js';
import {commandAllows,isOperatorCommandExpired,parseOperatorCommand} from './krx-operator-command.js';
import {krxEntryStatus,markets,seoulDay,validateKrxEntryEligibility} from './krx-universe.js';
import {desktopState} from '../public/desktop.js';
import {krxBudgetCaps,krxBudgetId,krxSlotCaps} from '../public/krx-budget.js';
import {matchingKrxCoverage} from '../public/krx-coverage.js';
import {canonicalIndustryCode,cleanIndustryLabel} from '../public/krx-industry.js';
import {krxSymbol,validateKrxAllocation} from '../public/krx-result.js';
import {planKrxPortfolio} from '../public/krx-sweep.js';
import {krxBarMs,krxReviewPolicy,priceOrigin,validKrxCost} from '../public/trade-case.js';

const ledgerName=/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.claim-\d{1,15}-[1-9]\d{0,2}\.json$/;
const iso=n=>new Date(n).toISOString();
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&iso(x)===x;
const changed=row=>Object.hasOwn(row,'targetBps')&&row.currentBps!==row.targetBps;
const maxClaims=krxSlotCaps.full+krxSlotCaps.urgent;
const unverified='원본 점검·수동 검토권·보유·판정 근거와 위험 승인을 다시 확인하세요.';
class ReviewError extends Error {}
function requireProof(ok,message=unverified){if(!ok)throw new ReviewError(message);}
async function redacted(read){
  try{return await read();}
  catch(error){if(error instanceof ReviewError)throw error;throw new ReviewError(unverified);}
}
async function directory(path){requireProof((await lstat(path)).isDirectory());}
async function text(path,limit=krxAutoReceiptLimit,optional=false){
  const raw=decodeKrxAutoBytes(await readKrxAutoBytes(path,limit));
  if(optional&&raw===undefined)return;
  requireProof(raw);
  return raw;
}
const read=async path=>parseKisJson(await text(path));
const consistentSource=(item,packet)=>!Object.hasOwn(item,'synthetic')||item.synthetic===packet.synthetic;
const immutable=['name','sector','sectorCode','sectorSource','listingMarket','currentBps','trigger','newsAt','quoteAt','newsTrigger','volume'];
function verifyRows(packet,result,now){
  const {draft}=packet;
  for(const data of [draft,result]){
    requireProof(data?.market==='KRX'&&data.state==='complete'&&data.reviewPolicy===krxReviewPolicy&&
      data.synthetic===packet.synthetic&&!hasObservationFields(data));
    desktopState(data);
  }
  requireProof(result.checkedAt===draft.checkedAt&&result.nextAt===draft.nextAt&&result.rows.length===draft.rows.length&&
    matchingKrxCoverage(draft,result));
  assertFreshDecision(result,now);
  for(const row of result.rows){
    const {symbol}=row,source=draft.rows.find(r=>r.symbol===symbol);
    requireProof(source&&!Object.hasOwn(source,'targetBps')&&immutable.every(key=>isDeepStrictEqual(row[key],source[key]))&&
      (source.route==='urgent'?row.route==='urgent':source.route==='skip'&&row.route!=='urgent'));
    if(row.route==='debate'||changed(row))requireProof(packet.review.includes(symbol));
    if(row.currentBps||changed(row))requireProof(row.quoteAt===iso(Math.floor(+now/krxBarMs)*krxBarMs));
    const fact=packet.facts.find(r=>r.symbol===symbol);
    if(changed(row))requireProof(fact?.fresh===true&&packet.priceEvidenceIds?.[symbol]===priceOrigin(symbol)&&
      row.tradeCase.roundTripCostBps===packet.roundTripCostBps?.[symbol]);
    if(Object.hasOwn(row,'sources')){
      const allowed=[...(source.sources??[]),...(fact?.news??[]).map(n=>({label:n.source,url:n.url,at:n.at}))];
      requireProof(Array.isArray(row.sources)&&row.sources.every(ref=>allowed.some(a=>a.label===ref.label&&a.at===ref.at&&a.url===ref.url)));
    }
  }
  validateKrxEntryEligibility(packet,result);
  validateKrxIndependentBasis(packet,result);
}

function verifyClaim(claim,entry,slot,routing){
  const {claimedAt,role,symbols,manualUrgency}=claim,at=Date.parse(claimedAt);
  const {checkedAt}=entry.result,recorded=Date.parse(entry.recordedAt);
  requireProof(claim.automatic===false&&claim.checkedAt===checkedAt&&claim.packetHash===entry.packetHash&&claim.slot===slot&&
    stamp(claimedAt)&&Date.parse(checkedAt)<=at&&at<=recorded&&['full','urgent'].includes(role)&&
    Array.isArray(symbols)&&symbols.length&&symbols.length<=20&&symbols.every(krxSymbol)&&new Set(symbols).size===symbols.length&&
    isDeepStrictEqual(symbols,entry.claimedSymbols)&&symbols.every(s=>(role==='full'?routing.debate:routing.urgent).includes(s)));
  if(role==='full'){
    requireProof(!manualUrgency&&Number.isInteger(claim.maxDebates)&&claim.maxDebates>0&&claim.maxDebates<=krxBudgetCaps.maxDebates);
  }else{
    const startBy=Math.min(at+urgentStartWindowMs,(slot+1)*krxBarMs),started=Date.parse(manualUrgency?.startedAt);
    requireProof(symbols.length===1&&claim.maxDebates===0&&manualUrgency?.version===1&&manualUrgency.startBy===iso(startBy)&&
      stamp(manualUrgency.startedAt)&&at<=started&&started<startBy&&started<=recorded);
  }
}

async function readRound(folder,decisionName,now){
  requireProof(typeof decisionName==='string'&&ledgerName.test(decisionName),'현재 검토권별 원장 파일명만 지정하세요.');
  requireProof(now instanceof Date&&Number.isFinite(+now));
  const day=seoulDay(now),slot=Math.floor(+now/krxBarMs),start=slot*krxBarMs;
  const dayDir=join(folder,day),claimDir=join(dayDir,'claims'),decisions=join(folder,'decisions');
  for(const path of [folder,dayDir,claimDir,decisions])await directory(path);
  const raw=await text(join(dayDir,iso(start).slice(11,16).replace(':','')+'Z.json'),krxAutoPacketLimit);
  const packet=parseKisJson(raw),checkedAt=packet.draft?.checkedAt;
  requireProof(stamp(checkedAt)&&start<=Date.parse(checkedAt)&&Date.parse(checkedAt)<=+now&&
    ['full','urgent'].includes(packet.mode)&&packet.reviewPolicy===krxReviewPolicy&&packet.budgetPolicy===krxBudgetId&&
    packet.portfolioBaseline?.source==='configured'&&[undefined,true].includes(packet.synthetic)&&
    [packet.draft.rows,packet.review,packet.facts,packet.daily].every(list=>Array.isArray(list)&&list.length<=20)&&
    packet.review.every(krxSymbol)&&new Set(packet.review).size===packet.review.length);
  const key=checkedAt.replaceAll(':','-'),prefix=key+'.claim-',names=await readdir(decisions);
  const round=names.filter(name=>name.startsWith(prefix)&&name.endsWith('.json'));
  requireProof(round.includes(decisionName)&&round.length<=maxClaims&&round.every(name=>ledgerName.test(name))&&
    !names.includes(key+'.json')&&!names.includes('.round-'+key),'현재 회차의 확정된 검토권 원장만 사용할 수 있습니다.');
  const routing=planKrxPortfolio(packet,now);
  requireProof(routing.sweep.complete);
  // checkKrxBudgetClaim reads the installed book and every same-slot claim. Bound those
  // inputs first and reject links, malformed text and pending automatic work.
  await read(join(folder,'positions.json'));
  const files=await readdir(claimDir),claims=new Map();
  const current=files.filter(file=>file===slot+'.json'||file.startsWith(slot+'-')&&/^\d+-\d+\.json$/.test(file));
  requireProof(current.length<=maxClaims&&!files.includes('.automatic-follow-through'));
  for(const file of current){
    const claim=await read(join(claimDir,file));
    requireProof(consistentSource(claim,packet));
    claims.set(file.slice(0,-5),claim);
  }
  const seen=new Set(),targets=new Map();
  let selected;
  for(const name of round){
    const entry=await read(join(decisions,name)),{claimId,recordedAt,result}=entry;
    requireProof(consistentSource(entry,packet)&&entry.version===2&&typeof claimId==='string'&&name===prefix+claimId+'.json'&&claims.has(claimId)&&
      (!Object.hasOwn(result,'claimId')||result.claimId===claimId)&&stamp(recordedAt)&&
      Date.parse(checkedAt)<=Date.parse(recordedAt)&&Date.parse(recordedAt)<=+now);
    verifyRows(packet,result,now);
    const claim=claims.get(claimId);
    verifyClaim(claim,entry,slot,routing);
    // kr:validate can bind a unique claim without repeating its ID inside result.
    // Later disjoint claims in this slot must not change that choice.
    const receipt=await checkKrxBudgetClaim(folder,raw,{...result,claimId},now);
    requireProof(receipt.claimId===claimId&&receipt.packetHash===entry.packetHash&&isDeepStrictEqual(receipt.claimedSymbols,entry.claimedSymbols));
    await checkKrxScaleApprovals(folder,result,receipt,new Date(recordedAt),async path=>{
      await directory(join(folder,'scale-confirmations'));
      const proof=await read(path);
      requireProof(consistentSource(proof,packet)&&stamp(proof.confirmedAt)&&Date.parse(proof.confirmedAt)>=Date.parse(claim.claimedAt));
      return proof;
    });
    for(const s of entry.claimedSymbols){requireProof(!seen.has(s));seen.add(s);}
    for(const row of result.rows.filter(changed))targets.set(row.symbol,row.targetBps);
    if(name===decisionName)selected={result,recordedAt,claimId,claim};
  }
  // Independent claims must stay within the portfolio limits even if no reduction fills.
  const all=packet.draft.rows.map(row=>targets.has(row.symbol)?{...row,targetBps:targets.get(row.symbol)}:row);
  validateKrxAllocation(all);
  validateKrxAllocation(all.map(({targetBps,...r})=>targetBps>r.currentBps?{...r,targetBps}:r));
  return {...selected,packet,expiresAt:iso(start+krxBarMs),synthetic:packet.synthetic===true};
}

export async function loadKisClaimReview(folder,decisionName,now=new Date()){
  const {result,recordedAt,expiresAt,synthetic}=await redacted(()=>readRound(folder,decisionName,now));
  return {result,recordedAt,expiresAt,synthetic};
}

const barOk=b=>[b?.o,b?.h,b?.l,b?.c,b?.v].every(n=>Number.isSafeInteger(n)&&n>0)&&
  b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c);
const decisionFields=['version','market','reviewPolicy','state','checkedAt','nextAt','coverage','rows','claimId','usage','comparison','lastChange','synthetic'];
const rowFields=['symbol',...immutable,'route','targetBps','reason','invalidate','sources','votes','riskReview','tradeCase','evidenceBasis','arguments','auditAlternative'];
function checkedPortfolio(packet,rows,symbol,session,calendar){
  let day;
  for(let i=1;i<=14;i++){
    const date=seoulDay(new Date(session.slot-i*86400000));
    if(krxSessionBounds(date,calendar)){day=date;break;}
  }
  requireProof(markets.every(m=>packet.universe?.dates?.[m]===session.day)&&
    day&&packet.historyQuality?.previousTradingDay===day&&Array.isArray(packet.issues)&&packet.draft.coverage?.markets);
  return rows.map(row=>{
    const currentBps=row.currentBps,sector=cleanIndustryLabel(row.sector),sectorCode=canonicalIndustryCode(row.sectorCode);
    const sectorSource=['KRX KIND','사용자 지정'].includes(row.sectorSource)?row.sectorSource:null;
    const item={symbol:row.symbol,listingMarket:row.listingMarket,sector,sectorCode,sectorSource,currentBps};
    // Even an unheld, unpriced row can join a supplier code to a manual sector label.
    if(!currentBps&&row.symbol!==symbol)return item;
    requireProof(sector&&sectorSource&&
      (row.sectorCode==null||sectorSource==='KRX KIND'&&sectorCode===row.sectorCode)&&
      krxEntryStatus(packet,row).status==='clear'&&row.quoteAt===iso(session.slot)&&!packet.issues.some(i=>i.symbol===row.symbol),
    '보유와 변경 종목 모두 당일 업종·직접 주권·거래 상태·시세가 확인되어야 합니다.');
    const fact=packet.facts.find(f=>f.symbol===row.symbol),intraday=fact?.bars,history=packet.daily.find(d=>d.symbol===row.symbol);
    requireProof(Array.isArray(intraday)&&intraday.length>0&&intraday.length<=8&&
      intraday.every((b,i)=>barOk(b)&&b.t===iso(session.slot-(intraday.length-i)*krxBarMs)&&Date.parse(b.t)>=session.start)&&
      Array.isArray(history?.bars)&&history.bars.length===Math.min(30,history.sessions)&&history.bars.length>=20&&
      history.bars.every((b,i)=>barOk(b)&&/^\d{8}$/.test(b.date)&&(!i||b.date>history.bars[i-1].date))&&
      history.bars.at(-1).date===day.replaceAll('-',''),'최근 완료봉·거래량과 전 거래일 일봉을 확인하세요.');
    const prior=intraday.at(-2)?.c;
    requireProof(fact.move===(prior?(intraday.at(-1).c-prior)/prior:null)&&isDeepStrictEqual(fact.volume,row.volume));
    return item;
  });
}

// Replay the scanner's emergency rule on the same completed bars and the single
// issuer-linked news item, rather than treating an urgent label as proof.
function verifySignal(packet,claim,row,session){
  const {symbol,trigger,newsTrigger}=row,fact=packet.facts.find(f=>f.symbol===symbol);
  const daily=packet.daily.find(d=>d.symbol===symbol),news=trigger==='news';
  const items=news?fact.news.filter(n=>articleEventKey(symbol,n)===newsTrigger?.key):[];
  if(news){
    const first=items[0],url=new URL(first.url);
    requireProof(url.protocol==='https:'&&!url.username&&!url.password&&first.source.trim()&&first.headline.trim()&&
      items.every(n=>isDeepStrictEqual(n,first)));
  }
  const timing={slot:session.slot,session,previousTradingDay:packet.historyQuality.previousTradingDay};
  const replay=buildDesktopCheck({now:new Date(packet.draft.checkedAt),timing,korean:true,
    series:[{symbol,bars:fact.bars,daily}],feed:{items}});
  const actual=replay.draft.rows[0],key=news?newsTrigger.key:symbol+':price:'+fact.priceShock?.at;
  requireProof(actual.route==='urgent'&&actual.trigger===trigger&&actual.newsAt===row.newsAt&&
    isDeepStrictEqual(actual.newsTrigger,newsTrigger)&&isDeepStrictEqual(replay.facts[0].priceShock,fact.priceShock)&&
    (!news||isDeepStrictEqual(actual.sources[0],packet.draft.rows.find(r=>r.symbol===symbol).sources[0]))&&
    [replay.eventKeys,packet.eventKeys,claim.signalKeys].every(keys=>Array.isArray(keys)&&keys.includes(key)));
}

// No caller-provided quantity, account, quote or order instruction is carried forward.
export async function loadKisDecision(folder,decisionName,now=new Date()){
  return redacted(async()=>{
    const {result,recordedAt,expiresAt,synthetic,claimId,claim,packet}=await readRound(folder,decisionName,now);
    const changes=result.rows.filter(changed);
    requireProof(changes.length===1,'예비 실행에는 비중을 변경하는 종목이 한 개여야 합니다.');
    requireProof(Object.keys(result).every(k=>decisionFields.includes(k))&&result.rows.every(r=>Object.keys(r).every(k=>rowFields.includes(k))),
      '검증된 모의 비중 이외의 주문 지시는 허용하지 않습니다.');
    const {symbol,listingMarket,currentBps,targetBps,quoteAt,tradeCase:{roundTripCostBps,grossEdgeBps}}=changes[0];
    const command=await text(join(folder,'operator-command.json'),krxAutoReceiptLimit,true);
    if(command!==undefined){
      parseKisJson(command.replace(/^\uFEFF/,''));
      const local=parseOperatorCommand(command);
      requireProof(isOperatorCommandExpired(local,now)||commandAllows(local,claim.role),'현재 운용 명령에 따라 예비 실행을 보류합니다.');
    }
    const calendar=await readKisCalendar(folder),session=krxSessionWindow(now,calendar);
    requireProof(session&&session.slot<session.end&&(claim.role==='urgent'||ordinarySlots(session.start,session.end).includes(session.slot)),
      '정규장 점검 시각과 거래일 설정을 확인하세요.');
    const costs=await read(join(folder,'costs.json'));
    requireProof(Object.entries(costs).every(([k,v])=>(k==='default'||krxSymbol(k))&&validKrxCost(v))&&
      (costs[symbol]??costs.default)===roundTripCostBps,'점검 후 거래비용 설정이 달라졌습니다.');
    const portfolio=checkedPortfolio(packet,result.rows,symbol,session,calendar);
    if(claim.role==='urgent')verifySignal(packet,claim,changes[0],session);
    const referenceKrw=packet.facts.find(f=>f.symbol===symbol).bars.at(-1).c;
    return {checkedAt:result.checkedAt,recordedAt,expiresAt,claimId,synthetic,symbol,listingMarket,
      side:targetBps>currentBps?'buy':'sell',currentBps,targetBps,quoteAt,referenceKrw,roundTripCostBps,grossEdgeBps,portfolio};
  });
}
