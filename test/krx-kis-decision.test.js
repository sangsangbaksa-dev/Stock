import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {link,mkdir,mkdtemp,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadKisClaimReview,loadKisDecision} from '../lib/krx-kis-decision.js';
import {writeSyntheticKisDecision} from '../lib/krx-kis-synthetic-decision.js';
import {krxCoverage} from '../lib/krx-coverage.js';
import {groupKrxSectors} from '../public/krx-industry.js';
import {planKrxPortfolio} from '../public/krx-sweep.js';
import {priceOrigin} from '../public/trade-case.js';
import {scanKisFixture} from './fixtures/krx-kis-scanner.js';

const day='2026-12-04',symbol='005930',iso=t=>day+'T'+t+'.000Z';
const json=value=>JSON.stringify(value)+'\n';
const put=(file,value)=>writeFile(file,json(value));
async function sample(t,side='buy'){
  const root=await mkdtemp(join(tmpdir(),'stock-kis-decision-')),folder=join(root,'kr');
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(folder);
  return editable({root,folder,...await writeSyntheticKisDecision(folder,side)},side);
}
async function editable({root,folder,decisionName,now,packetFile,claimId='997972-1'},side){
  const paths={packet:packetFile??join(folder,day,'0200Z.json'),claim:join(folder,day,'claims',claimId+'.json'),
    entry:join(folder,'decisions',decisionName),positions:join(folder,'positions.json'),costs:join(folder,'costs.json'),
    calendar:join(folder,'calendar.json')};
  if(side==='buy')paths.scale=join(folder,'scale-confirmations',(await readdir(join(folder,'scale-confirmations')))[0]);
  const data={};
  for(const [key,path] of Object.entries(paths))data[key]=JSON.parse(await readFile(path,'utf8'));
  // Rebind changed source bytes in structural negative cases to exercise checks beyond the hash comparison.
  async function stage(edit){
    const next=structuredClone(data);
    edit(next,next.entry.result.rows.find(r=>r.symbol===symbol));
    if(json(data.packet)!==json(next.packet)){
      const hash=createHash('sha256').update(json(next.packet)).digest('hex');
      for(const receipt of [next.entry,next.claim,next.scale])if(receipt)receipt.packetHash=hash;
    }
    await Promise.all(Object.entries(paths).map(([key,path])=>put(path,next[key])));
    return next;
  }
  const read=(at=now,name=decisionName)=>loadKisDecision(folder,name,at);
  const review=()=>loadKisClaimReview(folder,decisionName,now);
  return {root,folder,decisionName,now,paths,data,stage,read,review};
}

test('synthetic cash entry and reduction pass the real kr:validate CLI and return only fixed decision fields',async t=>{
  for(const side of ['buy','sell']){
    const f=await sample(t,side),input=join(f.root,'proposal.json');
    await put(input,f.data.entry.result);
    await rename(f.paths.entry,join(f.root,'generated-original.json'));
    const fixed='data:text/javascript,'+encodeURIComponent(
      'const D=Date,s='+JSON.stringify(iso('02:03:00'))+';globalThis.Date=class extends D{constructor(...a){super(...(a.length?a:[s]));}static now(){return D.parse(s)}};'+
      'globalThis.fetch=()=>{throw Error("network denied")};');
    const cli=fileURLToPath(new URL('../scripts/desktop-check.mjs',import.meta.url));
    const env={MARKET_DESK_DIR:f.root,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})};
    const validation=spawnSync(process.execPath,['--import',fixed,cli,'--validate',input,f.paths.packet],{env,encoding:'utf8',timeout:10000});
    assert.ifError(validation.error);
    assert.equal(validation.status,0,validation.stderr);
    assert.equal(JSON.parse(validation.stdout).ledger,f.paths.entry);
    const review=await f.review();
    assert.equal(review.synthetic,true);
    assert.deepEqual(review.result,f.data.entry.result);
    const currentBps=side==='buy'?0:800;
    assert.deepEqual(await f.read(),{checkedAt:iso('02:02:00'),recordedAt:iso('02:03:00'),quoteAt:iso('02:00:00'),
      expiresAt:iso('02:30:00'),claimId:'997972-1',synthetic:true,symbol,listingMarket:'KOSPI',side,currentBps,
      targetBps:800-currentBps,referenceKrw:70000,roundTripCostBps:20,grossEdgeBps:40,
      portfolio:[{symbol,currentBps,listingMarket:'KOSPI',sector:'합성 반도체',sectorSource:'KRX KIND',sectorCode:'C26'}]});
    assert.deepEqual(JSON.parse(await readFile(f.paths.positions,'utf8')),f.data.positions);
  }
});

test('offline scanner, actual claims and validation produce compatible KIS inputs in both directions',async t=>{
  for(const side of ['buy','sell']){
    const {folder,decisionName,now,claimId}=await scanKisFixture(t,side,{extraHolding:side==='sell'});
    const decision=await loadKisDecision(folder,decisionName,now);
    assert.equal(decision.synthetic,false); // Ordinary scanner format, only ever in this isolated offline test.
    assert.deepEqual([decision.claimId,decision.symbol,decision.side,decision.referenceKrw],[claimId,symbol,side,70000]);
    assert.equal(decision.portfolio.length,3);
    assert.equal(decision.portfolio.filter(r=>r.currentBps).length,side==='buy'?0:2);
    assert.equal(decision.portfolio.find(r=>r.symbol==='900001').sectorSource,'사용자 지정');
  }
});

test('only current, committed claim filenames work and errors do not include local data',async t=>{
  const f=await sample(t);
  for(const name of ['../'+f.decisionName,f.paths.entry,'997972.watch.json','997972.rules.json',
    f.decisionName.replace('.claim-997972-1',''),f.decisionName.replace('-1.json','-2.json')]){
    await assert.rejects(f.read(f.now,name));
  }
  for(const now of [new Date(NaN),new Date(iso('02:02:59')),new Date(iso('02:30:00')),new Date('2026-12-05T02:04:00Z')])
    await assert.rejects(f.read(now));
  assert.equal((await f.read(new Date(iso('02:29:59')))).side,'buy');
  const sensitive='PRIVATE-FIXTURE-CONTENT';
  await writeFile(f.paths.entry,'{"invalid":'+sensitive);
  await assert.rejects(f.read(),error=>!error.message.includes(sensitive)&&!error.message.includes(f.root));
  await f.stage(()=>{});
  await writeFile(f.paths.packet,json(f.data.packet)+' ');
  await assert.rejects(f.review());
  await f.stage(()=>{});
  await mkdir(join(f.folder,'decisions','.round-2026-12-04T02-02-00.000Z'));
  await assert.rejects(f.review(),/확정된/);
});

test('reject automatic, stale, modified, over-scope and unapproved claims even if filenames match',async t=>{
  const f=await sample(t);
  for(const [name,edit] of Object.entries({
    version:({entry})=>entry.version=1,
    recordedEarly:({entry})=>entry.recordedAt=iso('02:01:00'),
    wrongClaim:({entry})=>entry.result.claimId='997972-2',
    wrongSymbols:({entry})=>entry.claimedSymbols=[],
    automatic:({claim})=>claim.automatic=true,
    slot:({claim})=>claim.slot++,
    hash:({claim})=>claim.packetHash='a'.repeat(64),
    scope:({claim})=>claim.symbols=['000660'],
    claimedLate:({claim})=>claim.claimedAt=iso('02:03:01'),
    absentApproval:({scale})=>scale.kind='unrelated',
    earlyApproval:({scale})=>scale.confirmedAt=iso('02:02:01'),
    lateApproval:({scale})=>scale.confirmedAt=iso('02:03:01'),
    currentBook:({positions})=>positions[symbol]=200,
    hiddenHolding:({positions})=>positions['000660']=100,
    observed:({entry})=>entry.result.observationOnly=true,
    watch:({entry})=>entry.result.modelReview={requested:1,responded:1},
    rules:({entry})=>entry.result.engine='local-rules',
    unmarked:({entry})=>delete entry.result.synthetic,
    coverage:({entry})=>entry.result.coverage.listed++,
    stalePolicy:({entry})=>entry.result.reviewPolicy--,
    sector:(_,row)=>row.sector='changed',
    reference:(_,row)=>row.sources=[{label:'unverified',url:'https://example.invalid',at:row.quoteAt}],
    disclosure:(_,row)=>row.evidenceBasis.independentId='fake',
    insufficientVotes:(_,row)=>row.votes.pop(),
    noRiskVote:(_,row)=>row.votes[1].voter='반론',
    inflatedPlan:(_,row)=>row.targetBps++,
    cost:(_,row)=>row.tradeCase.roundTripCostBps++,
    noMargin:(_,row)=>row.tradeCase.grossEdgeBps=21,
    staleQuote:(_,row)=>row.quoteAt=iso('01:59:00'),
    paper:({packet})=>packet.portfolioBaseline.source='paper',
    deniedRoute:({packet})=>packet.review=[],
    issue:({packet})=>packet.issues=[{symbol,issue:'미확인'}],
    history:({packet})=>packet.daily[0].sessions=19,
    risk:({packet})=>packet.entryEligibility[symbol].block='시장경보 지정',
    leverage:({packet})=>packet.entryEligibility[symbol].group='EF',
    postEvent:({packet})=>Object.assign(packet.daily[0].bars.at(-1),{h:80000,c:80000}),
    dilution:({packet})=>packet.dilution[symbol].status='dilution',
  })){
    await f.stage(edit);
    await assert.rejects(f.review(),undefined,name);
  }
});

test('single-symbol preview checks live local guards and rejects injected order data or inconsistent closed bars',async t=>{
  const f=await sample(t,'sell');
  for(const [name,edit] of Object.entries({
    instruction:(_,row)=>row.quantity=10,
    leverage:({entry})=>entry.result.leverage=2,
    staleSettings:({costs})=>costs.default++,
    closed:({calendar})=>calendar[day]=null,
    lateOpen:({calendar})=>calendar[day].open='10:00',
    incompleteListing:({packet})=>delete packet.universe.dates.KONEX,
    unverifiedEquity:({packet})=>delete packet.entryEligibility[symbol],
    notTradable:({packet})=>packet.entryEligibility[symbol].block='거래정지',
    dailyGap:({packet})=>packet.historyQuality.previousTradingDay='2026-12-01',
    noVolume:({packet})=>packet.facts[0].bars.at(-1).v=0,
    unfinished:({packet})=>packet.facts[0].bars.at(-1).t=iso('02:00:00'),
    conflict:({packet})=>packet.facts[0].bars.at(-1).h=61000,
  })){
    await f.stage(edit);
    await assert.rejects(f.read(),undefined,name);
  }
  await f.stage(()=>{});
  const command=join(f.folder,'operator-command.json');
  await put(command,{version:1,mode:'observe-only',untilDate:day,note:''});
  await assert.rejects(f.read(),/운용 명령/);
  await put(command,{version:1,mode:'urgent-only',untilDate:day,note:''});
  await assert.rejects(f.read(),/운용 명령/);
  await put(command,{version:1,mode:'observe-only',untilDate:'2026-12-03',note:''});
  assert.equal((await f.read()).side,'sell');
  await link(f.paths.entry,join(f.root,'linked-decision.json'));
  await assert.rejects(f.read());
});

test('a hold is a valid review, never a preview',async t=>{
  const f=await sample(t);
  await f.stage(({packet,entry})=>entry.result=structuredClone(packet.draft));
  assert.equal((await f.review()).result.rows[0].targetBps,undefined);
  await assert.rejects(f.read(),/한 개/);
});

function secondHolding({packet:p,entry,positions,claim},row){
  const alt='9F1234',priceId=priceOrigin(alt),filingId='20261204999998',independentId='krx:opendart:'+filingId;
  positions[alt]=800;
  p.portfolioBaseline.symbols.push(alt);
  p.draft.rows.push({...p.draft.rows[0],symbol:alt,sectorCode:'C27',sector:'합성 기계'});
  p.review.push(alt);
  p.daily.push({...p.daily[0],symbol:alt});
  p.facts.push({...p.facts[0],symbol:alt});
  p.universe.total=p.universe.counts.KOSPI=2;
  p.entryEligibility[alt]=p.entryEligibility[symbol];
  p.roundTripCostBps[alt]=20;
  p.priceEvidenceIds[alt]=priceId;
  p.independentEvidence[alt]=[{...p.independentEvidence[symbol][0],symbol:alt,filingId,id:independentId,
    url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}];
  p.routePlan=planKrxPortfolio(p);
  const listings=p.draft.rows.map(r=>({symbol:r.symbol,market:r.listingMarket}));
  const series=p.daily.map(d=>({symbol:d.symbol,daily:d}));
  entry.result.coverage=p.draft.coverage=krxCoverage(listings,p.draft.rows,series,p.draft.checkedAt);
  entry.result.rows.push({...row,...p.draft.rows[1],route:'debate',evidenceBasis:{priceId,independentId,support:'합성 자료'},
    votes:row.votes.map(v=>({...v,origins:[priceId]}))});
  claim.maxDebates=2;
  claim.symbols.push(alt);
  entry.claimedSymbols.push(alt);
}

test('two changes are reviewable but the one-intent adapter never silently picks one',async t=>{
  const f=await sample(t,'sell');
  await f.stage(secondHolding);
  assert.equal((await f.review()).result.rows.filter(r=>r.targetBps===0).length,2);
  await assert.rejects(f.read(),/한 개/);
  await f.stage((data,row)=>{
    secondHolding(data,row);
    data.entry.result.rows[1]=data.packet.draft.rows[1];
  });
  assert.deepEqual((await f.read()).portfolio.map(r=>[r.symbol,r.currentBps]),[[symbol,800],['9F1234',800]]);
});

test('unheld sector aliases remain in the grouping graph without requiring quotes or industry data',async t=>{
  const f=await sample(t,'sell');
  const {packet}=await f.stage((data,row)=>{
    secondHolding(data,row);
    const {packet:p,entry}=data;
    p.draft.rows.push({symbol:'8A0000',sector:'합성 반도체',sectorCode:'C27',sectorSource:'KRX KIND',route:'skip',quoteAt:null,currentBps:0},
      {symbol:'8B0000',route:'skip',quoteAt:null,currentBps:0});
    entry.result.rows=[row,...p.draft.rows.slice(1)];
    p.universe.total=p.universe.counts.KOSPI=4;
    for(const r of p.draft.rows)r.listingMarket='KOSPI';
    const listings=p.draft.rows.map(r=>({symbol:r.symbol,market:r.listingMarket}));
    entry.result.coverage=p.draft.coverage=krxCoverage(listings,p.draft.rows,p.daily.map(d=>({symbol:d.symbol,daily:d})),p.draft.checkedAt);
  });
  const {portfolio}=await f.read(),groups=groupKrxSectors(portfolio);
  assert.equal(portfolio.length,4);
  assert.deepEqual(groups,groupKrxSectors(packet.draft.rows));
  assert.equal(groups[0],groups[1]);
  assert.equal(groups[3],null);
});

test('an earlier hold remains bound to its receipt after a separate same-slot claim',async t=>{
  const f=await sample(t,'sell');
  const {claim}=await f.stage((data,row)=>{
    secondHolding(data,row);
    data.entry.result=structuredClone(data.packet.draft);
    data.claim.maxDebates=1;
    data.claim.symbols=data.entry.claimedSymbols=[symbol];
  });
  await put(join(f.folder,day,'claims','997972-2.json'),{...claim,symbols:['9F1234'],claimedAt:iso('02:03:20')});
  assert.ok((await f.review()).result.rows.every(r=>r.targetBps===undefined));
});

test('a competing ledger cannot reuse a claimed symbol even with another in-scope claim',async t=>{
  const f=await sample(t,'sell'),claimId='997972-2';
  const other=structuredClone(f.data.entry);
  other.claimId=other.result.claimId=claimId;
  await put(join(f.folder,day,'claims',claimId+'.json'),f.data.claim);
  await put(join(f.folder,'decisions',f.decisionName.replace(f.data.entry.claimId,claimId)),other);
  await assert.rejects(f.review());
});

test('the scanner price shock, started manual claim and independent risk approval must all match',async t=>{
  const f=await editable(await scanKisFixture(t,'sell',{trigger:'price'}),'sell');
  assert.equal((await f.read()).side,'sell');
  for(const invalidate of [
    ({claim})=>delete claim.manualUrgency,
    ({claim})=>claim.manualUrgency.startedAt=null,
    ({claim})=>claim.manualUrgency.startedAt=iso('02:01:30'),
    ({claim})=>claim.manualUrgency.startedAt=iso('02:03:01'),
    ({claim})=>claim.signalKeys=[],
    ({packet})=>packet.eventKeys=[],
    ({packet})=>packet.facts.find(r=>r.symbol===symbol).priceShock.move=-.1,
    ({packet})=>packet.facts.find(r=>r.symbol===symbol).priceShock.at=iso('01:30:00'),
    (_,row)=>row.riskReview.targetBps=100,
    (_,row)=>delete row.riskReview,
  ]){
    await f.stage(invalidate);
    await assert.rejects(f.read());
  }
});

test('the scanner issuer news must be unambiguous and precede the completed candle',async t=>{
  const f=await editable(await scanKisFixture(t,'sell',{trigger:'news'}),'sell');
  assert.equal((await f.read()).side,'sell');
  await f.stage(({packet})=>{
    const {news}=packet.facts.find(x=>x.symbol===symbol);
    news.push({...news[0],headline:'상충하는 다른 기사'});
  });
  await assert.rejects(f.read());
  await f.stage(({packet,entry})=>{
    const at=iso('01:31:00');
    packet.facts.find(x=>x.symbol===symbol).news[0].at=at;
    for(const source of [packet.draft,entry.result]){
      const row=source.rows.find(r=>r.symbol===symbol);
      row.newsAt=row.newsTrigger.at=row.sources[0].at=at;
    }
  });
  await assert.rejects(f.read());
});

test('a synthetic book requires a separate empty temporary directory',async t=>{
  const f=await sample(t);
  await assert.rejects(writeSyntheticKisDecision(f.folder),/임시 폴더/);
  const installed=join(f.root,'.market-desk','kr');
  await mkdir(installed,{recursive:true});
  await assert.rejects(writeSyntheticKisDecision(installed),/임시 폴더/);
  await assert.rejects(writeSyntheticKisDecision(installed,'other'),/방향/);
  assert.deepEqual(await readdir(installed),[]);
});
