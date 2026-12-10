import {krxEntryStatus} from './krx-universe.js';
import {hasKrxFrozenIndependentBasis} from './krx-manual-proof.js';
import {usageMaxAgeMs} from '../public/krx-budget.js';
import {maxKrxDebates,planKrxPortfolio,validKrxPositions} from '../public/krx-sweep.js';
import {krxBarMs,priceOrigin} from '../public/trade-case.js';
import {krxPostEventStatus} from '../public/krx-event-guard.js';
import {krxSeasonTag} from '../public/krx-season.js';

const compact=n=>Number.isFinite(n)&&Number.isFinite(n*100)?Math.round(n*100)/100:null;
const mark=value=>Number.isInteger(value)&&value>=0&&value<=10000;

export function buildKrxTriageScreen(packet,authorized,usage,now) {
  if (!Array.isArray(packet.draft?.rows)||packet.draft.rows.length>20||
      !Array.isArray(authorized)||!authorized.length||new Set(authorized).size!==authorized.length) return null;
  const routing=planKrxPortfolio(packet,now);
  if (!routing.sweep.complete||authorized.some(symbol=>!routing.debate.includes(symbol))) return null;
  const {positions,source}=routing.sweep;
  const held=new Map(positions.map(position=>[position.symbol,position.route]));
  const rows=new Map(packet.draft.rows.map(row=>[row.symbol,row]));
  const facts=new Map(packet.facts.map(fact=>[fact.symbol,fact]));
  const daily=new Map(packet.daily.map(item=>[item.symbol,item.sessions]));
  const dailyBars=new Map(packet.daily.map(item=>[item.symbol,item.bars]));
  const paper=source==='paper'?Object.fromEntries((packet.paperBasket?.holdings??[]).map(row=>[row.symbol,row.paperBps])):{};
  const paperKnown=source==='paper'&&Object.keys(paper).length===held.size&&
    [...held.keys()].every(symbol=>mark(paper[symbol])&&paper[symbol]>0)&&validKrxPositions(paper);
  // 연말 소형주 반등 창 안의 소형주만 표시한다. 범위(scope)는 바꾸지 않는다.
  const season=symbol=>krxSeasonTag(packet,symbol);
  function summary(symbol) {
    const row=rows.get(symbol),fact=facts.get(symbol),vol=fact.volume;
    const volume=Number.isFinite(vol?.percent)&&Number.isInteger(vol.samples)&&vol.samples>=3
      ?{changePct:compact(vol.percent),samples:vol.samples}:null;
    // This is a directional ceiling for review, never a signal or approval.
    // A recent large move or volume spike lost to peers over 5-20 sessions in the 2013-2026 replay,
    // so increases are not reviewed there; held names may still be reviewed for a reduction.
    const event=krxPostEventStatus(dailyBars.get(symbol));
    const diluted=packet.dilution?.[symbol]?.status==='dilution';
    const scope=source!=='configured'?'observation-only':
      krxEntryStatus(packet,row).status==='clear'&&event.status==='clear'&&!diluted?'paper-increase-review':
      held.has(symbol)?'reduce-only':'observation-only';
    return {symbol,quoteAt:row.quoteAt,held:held.has(symbol),scope,positionBps:source==='configured'?
      (mark(row.currentBps)?row.currentBps:null):paperKnown?(paper[symbol]??0):null,
      moveBps:Number.isFinite(fact.move)?compact(fact.move*10000):null,
      sameSlotVolume:volume,dailySessions:daily.get(symbol),
      postEvent:event.status==='event'?{date:event.date,moveBps:event.moveBps,volumeRatio:event.volumeRatio}:event.status,
      ...(diluted?{dilution:{source:packet.dilution[symbol].source,date:packet.dilution[symbol].date}}:{}),
      ...(season(symbol)?{season:season(symbol)}:{})};
  }
  const holdings=[...held].map(([symbol,route])=>({...summary(symbol),route}));
  const candidates=authorized.map(symbol=>{
    const item=summary(symbol);
    return {...item,roundTripCostBps:packet.roundTripCostBps[symbol],priceEvidenceId:priceOrigin(symbol),
      paperChangeProof:item.scope!=='observation-only'&&hasKrxFrozenIndependentBasis(packet,symbol,packet.draft.checkedAt)
        ?'pinned-pair':'missing-pinned-pair'};
  });
  const checked=Date.parse(packet.draft.checkedAt),expires=Math.min(
    (Math.floor(checked/krxBarMs)+1)*krxBarMs,checked+krxBarMs,Date.parse(usage?.checkedAt)+usageMaxAgeMs,
    ...[...holdings,...candidates].map(row=>Date.parse(row.quoteAt)+krxBarMs),
  );
  if (!(expires>+now)) return null;
  return {version:1,source,checkedAt:packet.draft.checkedAt,expiresAt:new Date(expires).toISOString(),
    maxDebates:Math.min(maxKrxDebates,candidates.length),
    evidenceReadyDebates:Math.min(maxKrxDebates,candidates.filter(c=>c.paperChangeProof==='pinned-pair').length),
    holdings,candidates};
}
