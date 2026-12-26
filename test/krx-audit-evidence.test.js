import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {auditDecisionRecords,prepareKrxAuditEvidence,validateAuditAlternatives} from '../lib/krx-audit-evidence.js';

const run=promisify(execFile);
const symbol='005930',prior='2026-11-25',today='2026-11-26',next='2026-11-27',monday='2026-11-30';
const stamp=(date,clock)=>date+'T'+clock+':00+09:00';
const quote={basisId:'unit-consistent',halted:false,corporateAction:false};
const daily=(day,open,close)=>({day,open,close,volume:23400,...quote});
const bars=(at,closeAt,open,volume=1000)=>({at:stamp(today,at),closeAt:stamp(today,closeAt),open,
  close:open,openVolume:volume,...quote});
const regular={open:'09:00',close:'15:30'};
function fixture() {
  return {version:1,market:'KRX',asOf:stamp(monday,'16:00'),participationBps:1000,
    calendar:{source:'검증된 거래일 fixture',complete:true,from:prior,through:monday,
      sessions:{[prior]:regular,[today]:regular,[next]:regular,[monday]:regular}},
    stocks:{[symbol]:{source:'가격 및 시가 체결량 fixture',basis:{kind:'raw',id:quote.basisId,
      actions:{source:'기업행사 fixture',from:prior,through:monday,complete:true,events:[]}},
      intraday:[bars('09:30','10:00',90),bars('10:00','10:30',100),bars('10:30','11:00',110)],
      daily:[daily(prior,100,100),daily(today,100,115),daily(next,115,115),daily(monday,115,117)]}}};
}
const alternative={targetBps:1000,horizonSessions:1,roundTripCostBps:20,origin:'krx:price:005930',reason:'당시 비교한 편입안'};
const trade={symbol,route:'debate',currentBps:0,targetBps:1000,tradeCase:{horizonSessions:1,roundTripCostBps:20}};
const hold={symbol,route:'skip',currentBps:0,quoteAt:stamp(today,'09:30'),auditAlternative:alternative};
const record=(row,extras={})=>({recordedAt:stamp(today,'09:40'),claimId:'123-1',claimedSymbols:[symbol],...extras,
  result:{market:'KRX',state:'complete',checkedAt:stamp(today,'09:32'),rows:[row]}});
const scored=(input,row=trade)=>auditDecisionRecords([record(row)],prepareKrxAuditEvidence(input)).rounds[0].rows[0];
const near=(value,expected)=>assert.ok(Math.abs(value-expected)<1e-7,`${value} != ${expected}`);

test('actual first post-recording open vs next day are distinct, exclude pre-decision bars',()=>{
  const result=scored(fixture());
  assert.equal(result.afterDecision.state,'scored');
  assert.equal(result.afterDecision.entryAt,'2026-11-26T01:00:00.000Z');
  assert.equal(result.afterDecision.capacityShares,100);
  near(result.afterDecision.netBps,1480);
  near(result.afterDecision.portfolioBps,148);
  assert.equal(result.nextSessionOpen.entryAt,'2026-11-27T00:00:00.000Z');
  assert.equal(result.nextSessionOpen.capacityShares,undefined);
  near(result.nextSessionOpen.netBps,-20);
});

test('audit rejects disagreeing verified opening and terminal intraday prices on the same daily basis',()=>{
 const input=fixture(),item=input.stocks[symbol];item.daily[2]=daily(next,100,115);
 const bar=(d,at,end,open,close)=>({at:stamp(d,at),closeAt:stamp(d,end),open,close,openVolume:1000,...quote});
 item.intraday.push(bar(today,'15:00','15:30',110,115),bar(next,'09:00','09:30',100,101),bar(next,'15:00','15:30',110,115));
 const score=x=>auditDecisionRecords([record(trade)],prepareKrxAuditEvidence(x)).rounds[0].rows[0];
 const ok=score(input);near(ok.afterDecision.netBps,1480);near(ok.nextSessionOpen.netBps,1480);
 const closes=structuredClone(input);for(const q of closes.stocks[symbol].intraday.filter(x=>x.closeAt.endsWith('15:30:00+09:00')))q.close=90;
 const bad=score(closes);for(const basis of ['afterDecision','nextSessionOpen'])assert.deepEqual(bad[basis],{state:'unscored',code:'daily-intraday-price-conflict'});
 const first=structuredClone(input);first.stocks[symbol].intraday.find(x=>x.at===stamp(next,'09:00')).open=120;
 assert.equal(score(first).nextSessionOpen.code,'daily-intraday-price-conflict');near(score(first).afterDecision.netBps,1480);
 const partial=structuredClone(input);partial.stocks[symbol].intraday=partial.stocks[symbol].intraday.filter(x=>!x.at.startsWith(next)&&!x.closeAt.endsWith('15:30:00+09:00'));
 near(score(partial).nextSessionOpen.netBps,1480);near(score(partial).afterDecision.netBps,1480);
});
test('earlier missing quotes or quantity never get skipped for a later favorable opening',()=>{
  let input=fixture();
  input.stocks[symbol].intraday.splice(1,1);
  assert.deepEqual(scored(input).afterDecision,{state:'unscored',code:'earlier-intraday-capacity-unverified'});
  assert.equal(scored(input).nextSessionOpen.state,'scored');
  input=fixture();
  input.stocks[symbol].intraday[1].openVolume=0;
  assert.equal(scored(input).afterDecision.entryAt,'2026-11-26T01:30:00.000Z');
  input.stocks[symbol].intraday[2].openVolume=null;
  assert.equal(scored(input).afterDecision.code,'earlier-intraday-capacity-unverified');
  input=fixture();
  input.asOf=stamp(today,'10:00');
  input.calendar.through=today;
  delete input.calendar.sessions[next];delete input.calendar.sessions[monday];
  input.stocks[symbol].intraday.splice(1);
  input.stocks[symbol].daily.splice(1);
  assert.deepEqual(scored(input).afterDecision,{state:'pending',code:'opening-window-not-complete'});
});

test('unadjusted split cannot be scored as a loss even if provider omitted its action flag',()=>{
  const input=fixture();
  input.stocks[symbol].daily[1]=daily(today,10000,10000);
  input.stocks[symbol].daily[0]=daily(prior,10000,10000);
  input.stocks[symbol].daily[2]=daily(next,5000,5000);
  input.stocks[symbol].daily[3]=daily(monday,5000,5000);
  input.stocks[symbol].intraday.forEach(row=>{row.open=10000;row.close=10000;});
  const two={...trade,tradeCase:{...trade.tradeCase,horizonSessions:2}};
  assert.equal(scored(input,two).afterDecision.code,'suspected-discontinuity');
  assert.equal(scored(input,two).nextSessionOpen.code,'suspected-discontinuity');
  input.stocks[symbol].basis.actions.events.push({day:next,type:'split'});
  assert.equal(scored(input,two).afterDecision.code,'corporate-action');
  assert.equal(scored(input,two).nextSessionOpen.code,'corporate-action');
  input.stocks[symbol].basis.actions.complete=false;
  assert.equal(scored(input,two).afterDecision.code,'corporate-basis-unverified');
});

test('declared split-adjusted series can score consistent values; mixed adjustment IDs cannot',()=>{
  const input=fixture(),stock=input.stocks[symbol];
  stock.basis.kind='adjusted';
  stock.basis.adjustment='split-adjusted';
  stock.basis.actions.events=[{day:next,type:'split'}];
  stock.daily[2].corporateAction=true;
  const two={...trade,tradeCase:{...trade.tradeCase,horizonSessions:2}};
  assert.equal(scored(input,two).afterDecision.state,'scored');
  stock.daily[2].basisId='raw';
  assert.equal(scored(input,two).afterDecision.code,'corporate-basis-unverified');
});

test('hold vs archived alternatives includes both preserving gain and avoiding loss, keeps blanks unscored',()=>{
  const input=fixture();
  const sample=scored(input,hold);
  assert.equal(sample.decision,'skip');
  near(sample.afterDecision.netBps,-1480);
  near(sample.nextSessionOpen.netBps,20);
  near(sample.afterDecision.alternativeNetBps,1480);
  const evidence=prepareKrxAuditEvidence(input);
  const unverified=auditDecisionRecords([record(hold,{claimId:null})],evidence).rounds[0].rows[0];
  assert.equal(unverified.afterDecision.code,'alternative-not-archived');
  const {auditAlternative,...blank}=hold;
  const result=auditDecisionRecords([record(blank),record(trade,{claimId:'123-2'})],evidence);
  assert.equal(result.counts.decisions.change,1);
  assert.equal(result.counts.decisions.skip,0);
  assert.equal(result.rounds[0].claimId,'123-2');
  assert.equal(scored(input,{...blank,route:'debate'}).decision,'hold');
  assert.equal(scored(input,blank).afterDecision.code,'alternative-not-archived');
});

test('audit alternative validator binds recorded local claim, untouched weights, actual quote and configured cost',()=>{
  const result=record(hold).result;
  const claim={role:'full',symbols:[symbol],automatic:false};
  const packet={draft:{rows:[hold]},priceEvidenceIds:{[symbol]:alternative.origin},roundTripCostBps:{[symbol]:20},
    daily:[{symbol,sessions:20}],facts:[{symbol,fresh:true}],issues:[]};
  assert.doesNotThrow(()=>validateAuditAlternatives(result,packet,claim));
  for(const [p,c,r] of [
    [packet,{...claim,symbols:[]},result],
    [{...packet,roundTripCostBps:{[symbol]:21}},claim,result],
    [{...packet,issues:[{symbol}]},claim,result],
    [packet,{...claim,automatic:true},result],
    [packet,claim,{...result,rows:[{...hold,targetBps:10}]}],
    [packet,claim,{...result,rows:[{...hold,auditAlternative:{...alternative,origin:'invented'}}]}],
  ]) assert.throws(()=>validateAuditAlternatives(r,p,c),/비교 대안/);
});

test('CLI audit keeps missing manifests unscored and accepts a verified local file without network',async t=>{
  const base=await mkdtemp(join(tmpdir(),'stock-scoring-cli-'));
  t.after(()=>rm(base,{force:true,recursive:true}));
  const folder=join(base,'kr','decisions');
  await mkdir(folder,{recursive:true});
  const entry=join(folder,'claim-file.claim-123-1.json');
  await writeFile(entry,JSON.stringify(record(trade)));
  let command=await run(process.execPath,['scripts/krx-audit.mjs'],{env:{...process.env,MARKET_DESK_DIR:base}});
  let result=JSON.parse(command.stdout);
  assert.equal(result.rounds[0].rows[0].afterDecision.code,'evidence-not-provided');
  assert.equal(result.rounds[0].rows[0].nextSessionOpen.code,'evidence-not-provided');
  const file=join(base,'evidence.json');
  const input=fixture();
  await writeFile(file,JSON.stringify(input));
  command=await run(process.execPath,['scripts/krx-audit.mjs',file],{env:{...process.env,MARKET_DESK_DIR:base}});
  result=JSON.parse(command.stdout);
  assert.equal(result.counts.afterDecision.scored,1);
  assert.equal(result.counts.nextSessionOpen.scored,1);
  for(const basis of ['afterDecision','nextSessionOpen']){
    assert.equal(result.decisionEdge[basis].verdict,'insufficient-sample');
    assert.equal(result.decisionEdge[basis].all.blockCount,1);
    assert.equal(result.decisionEdge[basis].all.pValue,result.decisionEdge[basis].all.blockMeanBps>0?0.5:1);
  }
  delete input.calendar.sessions[next];
  assert.throws(()=>prepareKrxAuditEvidence(input),/빠짐없이/);
});

test('audit writer treats equal UTC instants as one decision and quarantines conflicting claim records',()=>{
 const row={symbol:'900001',route:'debate',currentBps:0,targetBps:800,tradeCase:{horizonSessions:1,basis:'synthetic',grossEdgeBps:40,roundTripCostBps:30}};
 const a={recordedAt:'2026-12-01T00:31:00.000Z',result:{market:'KRX',state:'complete',checkedAt:'2026-12-01T00:30:00.000Z',rows:[row]}};
 const b={recordedAt:'2026-12-01T09:31:00+09:00',result:{...a.result,checkedAt:'2026-12-01T09:30:00+09:00'}};
 const dedup=auditDecisionRecords([a,b],null);assert.equal(dedup.counts.decisions.change,1);assert.equal(dedup.rounds.length,1);
 assert.equal(dedup.rounds[0].checkedAt,'2026-12-01T00:30:00.000Z');
 const conflicting={...b,result:{...b.result,rows:[{...row,targetBps:900}]}};
 const result=auditDecisionRecords([a,conflicting],null);
 assert.equal(result.rounds[0].rows[0].nextSessionOpen.code,'conflicting-decision-records');
 assert.deepEqual(result,auditDecisionRecords([conflicting,a],null));
});

test('conflicting archived change and alternative cannot create a favorable audit by priority',async()=>{
 const {normaliseAuditDecisions}=await import('../public/krx-three-strike.js');
 const input=fixture();input.stocks[symbol].daily[2]=daily(next,100,115);
 const evidence=prepareKrxAuditEvidence(input),a=record(trade),b=record(hold,{claimId:'123-2'});
 near(auditDecisionRecords([a],evidence).rounds[0].rows[0].nextSessionOpen.netBps,1480);
 near(auditDecisionRecords([b],evidence).rounds[0].rows[0].nextSessionOpen.netBps,-1480);
 const x=auditDecisionRecords([a,b],evidence);
 assert.deepEqual(x,auditDecisionRecords([b,a],evidence));assert.deepEqual(x,auditDecisionRecords([a,b,a],evidence));
 for(const basis of ['afterDecision','nextSessionOpen']){
   assert.equal(x.rounds[0].rows[0][basis].code,'conflicting-decision-records');assert.equal(x.counts[basis].scored,0);assert.equal(x.counts[basis].unscored,1);assert.equal(normaliseAuditDecisions(x.rounds,{basis}).invalid,1);
 }
 const filler=record({symbol,route:'skip',currentBps:0},{claimId:'123-3',claimedSymbols:[]});
 assert.deepEqual(auditDecisionRecords([filler,a],evidence),auditDecisionRecords([a],evidence));
 assert.deepEqual(auditDecisionRecords([filler,b],evidence),auditDecisionRecords([b],evidence));
});
test('weekend audit evidence cannot manufacture a profitable next-session opening',()=>{
 const input=fixture(),sat='2026-11-28',sun='2026-11-29';
 const rec=record(trade);rec.recordedAt=stamp(next,'09:40');rec.result.checkedAt=stamp(next,'09:32');
 input.calendar.sessions[sat]=regular;input.calendar.sessions[sun]=null;
 input.stocks[symbol].daily=[daily(prior,100,100),daily(today,100,100),daily(next,100,100),daily(sat,100,110),daily(monday,100,90)];
 assert.throws(()=>prepareKrxAuditEvidence(input),/주말/);
 input.calendar.sessions[sat]=null;input.stocks[symbol].daily=input.stocks[symbol].daily.filter(d=>d.day!==sat);
 const actual=auditDecisionRecords([rec],prepareKrxAuditEvidence(input)).rounds[0].rows[0].nextSessionOpen;
 assert.equal(actual.state,'scored');assert.equal(actual.entryDay,monday);near(actual.netBps,-1020);
});
test('known weekday exchange holidays cannot create a fictitious profitable audit entry or hide the true session',()=>{
 const a='2026-10-07',b='2026-10-08',holiday='2026-10-09',c='2026-10-12',input=fixture();
 input.asOf=stamp(c,'16:00');input.calendar={source:'synthetic exchange-calendar contradiction',complete:true,from:a,through:c,sessions:{[a]:regular,[b]:regular,[holiday]:regular,[c]:regular}};
 const item=input.stocks[symbol];item.basis.actions.from=a;item.basis.actions.through=c;item.intraday=[];item.daily=[daily(a,100,100),daily(b,100,100),daily(holiday,100,110),daily(c,100,90)];
 const rec=record(trade);rec.recordedAt=stamp(b,'09:40');rec.result.checkedAt=stamp(b,'09:32');
 assert.throws(()=>prepareKrxAuditEvidence(input),/2026-10-09.*개장.*휴장/);
 input.calendar.sessions[holiday]=null;item.daily=item.daily.filter(x=>x.day!==holiday);
 const actual=auditDecisionRecords([rec],prepareKrxAuditEvidence(input)).rounds[0].rows[0].nextSessionOpen;
 assert.equal(actual.state,'scored');assert.equal(actual.entryDay,c);near(actual.netBps,-1020);
 input.calendar.sessions[c]=null;item.daily=item.daily.filter(x=>x.day!==c);
 assert.throws(()=>prepareKrxAuditEvidence(input),/2026-10-12.*개장.*휴장/);
});
test('dates outside the bounded session table retain declared weekday closure and special hours',()=>{
 const input=fixture();input.calendar={source:'synthetic 2024 calendar',complete:true,from:'2024-01-01',through:'2024-01-02',sessions:{'2024-01-01':null,'2024-01-02':{open:'10:00',close:'15:30'}}};input.asOf='2024-01-02T16:00:00+09:00';input.stocks={};
 const result=prepareKrxAuditEvidence(input);assert.deepEqual(result.dates,['2024-01-02']);
});

test('explicit confirmed later opening cannot be moved to an earlier audit fill',()=>{
 const input=fixture();input.calendar={source:'synthetic session hours',complete:true,from:'2027-01-04',through:'2027-01-04',sessions:{'2027-01-04':regular}};
 input.asOf='2027-01-04T16:00:00+09:00';input.stocks={};const now=new Date('2027-01-05T00:00:00Z');
 assert.throws(()=>prepareKrxAuditEvidence(input,now),/2027-01-04.*개장 시각/);
 input.calendar.sessions['2027-01-04']={open:'10:00',close:'15:30'};
 assert.equal(prepareKrxAuditEvidence(input,now).sessions.get('2027-01-04').start,Date.parse('2027-01-04T10:00:00+09:00'));
});

test('truncated known calendar cannot turn an overdue loss into pending and improve edge',async()=>{
 const {isKrxSession}=await import('../public/krx-sessions.js'),{decisionEdge}=await import('../public/krx-quant-stats.js'),{threeStrike}=await import('../public/krx-three-strike.js');
 const calendar={},days=[];for(let t=Date.parse('2026-01-05T00:00:00Z');days.length<83;t+=86400000){const d=new Date(t).toISOString().slice(0,10);if(isKrxSession(d)){calendar[d]=regular;days.push(d);}else calendar[d]=null;}
 // Include enough observed sessions to reach the last decision's next-session outcome.
 const dailyRows=days.map(d=>daily(d,10000,10100)),records=Array.from({length:21},(_,i)=>{const d=days[1+4*i];return {recordedAt:stamp(d,'10:01'),claimId:'20-'+(i+1),claimedSymbols:[symbol],result:{market:'KRX',state:'complete',checkedAt:stamp(d,'10:00'),rows:[trade]}};});
 const stop=days[81],exit=days[82];dailyRows.at(-1).close=7000;
 const input={version:1,market:'KRX',asOf:stamp('2026-12-24','16:00'),participationBps:1000,calendar:{source:'synthetic',complete:true,from:days[0],through:exit,sessions:calendar},stocks:{[symbol]:{source:'synthetic',basis:{kind:'raw',id:quote.basisId,actions:{source:'synthetic',from:days[0],through:exit,complete:true,events:[]}},intraday:[],daily:dailyRows}}};
 const now=new Date('2026-12-24T16:01:00+09:00');
 const audit=x=>auditDecisionRecords(records,prepareKrxAuditEvidence(x,now)),edge=x=>decisionEdge(x.rounds,{evidenceAsOf:x.evidenceAsOf,now:+now});
 const all=audit(input);assert.equal(edge(all).verdict,'edge-not-shown');assert.ok(edge(all).all.meanBps<0);
 const gap=structuredClone(input);gap.stocks[symbol].daily.pop();assert.equal(edge(audit(gap)).verdict,'incomplete-evidence');
 const truncated=structuredClone(gap);truncated.calendar.through=stop;delete truncated.calendar.sessions[exit];
 const bad=audit(truncated),last=bad.rounds.at(-1).rows[0].nextSessionOpen;
 assert.deepEqual(last,{state:'unscored',code:'calendar-coverage-unverified'});assert.equal(edge(bad).verdict,'incomplete-evidence');
 // Imported canonical file must also fail closed for an explicitly overdue pending claim.
 const legacy=structuredClone(bad);legacy.rounds.at(-1).rows[0].nextSessionOpen={state:'pending',code:'next-session-not-complete'};
 assert.equal(edge(legacy).verdict,'incomplete-evidence');assert.equal(threeStrike(legacy.rounds,{evidenceAsOf:legacy.evidenceAsOf,now:+now}).unresolvedOutcomes,1);
 // Capture before the next actual close is genuinely pending, even if imported much later.
 legacy.evidenceAsOf=stamp(stop,'16:00');assert.equal(edge(legacy).verdict,'edge-observed');
 const early=structuredClone(truncated);early.asOf=stamp(stop,'16:00');const pending=audit(early);assert.deepEqual(pending.rounds.at(-1).rows[0].nextSessionOpen,{state:'pending',code:'next-session-not-complete'});
});
