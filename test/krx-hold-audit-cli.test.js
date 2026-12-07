import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pinKrxIndependentEvidence} from '../lib/krx-manual-proof.js';
import {krxEntryPolicy} from '../lib/krx-universe.js';
import {parseFlowImport} from '../public/flow-observation.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxPortfolioBaseline} from '../public/krx-sweep.js';
import {krxReviewPolicy,priceOrigin} from '../public/trade-case.js';

const prior='2024-06-10', day='2024-06-11', next='2024-06-12';
const checkedAt=day+'T00:32:00.000Z', quoteAt=day+'T00:30:00.000Z', recordedAt=day+'T00:35:00.000Z';
const stamp=(date,clock)=>date+'T'+clock+':00+09:00';
const symbols=['990001','990002'], [withArchive,withoutArchive]=symbols;
const keyed=fn=>Object.fromEntries(symbols.map(s=>[s,fn(s)]));
const positions=keyed(()=>800), cost=20;
const draft={version:1,market:'KRX',reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,nextAt:null,
  rows:symbols.map(symbol=>({symbol,currentBps:positions[symbol],listingMarket:'KOSPI',route:'skip',quoteAt,sources:[]}))};
const currentMaterial=symbols.map((symbol,i)=>{
  const filingId=day.replaceAll('-','')+String(i+1).padStart(6,'0');
  return {filingId,symbol,corpCode:String(i+1).padStart(8,'0'),publishedDate:day,
    title:'합성 OpenDART 공시',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId};
});
const independentEvidence=pinKrxIndependentEvidence(draft.rows,[{version:1,source:'OpenDART',complete:true,
  day,checkedAt:quoteAt,currentMaterial}],quoteAt);
const packet={mode:'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,draft,review:symbols,
  portfolioBaseline:krxPortfolioBaseline(positions,null),universe:{dates:{KOSPI:day}},
  entryEligibility:keyed(()=>({policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null})),
  facts:symbols.map(symbol=>({symbol,fresh:true,move:.02})),daily:symbols.map(symbol=>({symbol,sessions:24})),
  priceEvidenceIds:keyed(priceOrigin),independentEvidence,roundTripCostBps:keyed(()=>cost)};
const alternative={targetBps:1200,origin:priceOrigin(withArchive),roundTripCostBps:cost,horizonSessions:1,
  reason:'합성 점검에서 비교만 한 확대안'};

function syntheticPrices(){
  const phase={open:'09:00',close:'15:30'};
  const marks={basisId:'synthetic',halted:false,corporateAction:false};
  const daily=(date,open,close)=>({day:date,open,close,volume:20000,...marks});
  return {version:1,market:'KRX',asOf:stamp(next,'16:00'),participationBps:1000,
    calendar:{source:'합성 거래일',complete:true,from:prior,through:next,sessions:{[prior]:phase,[day]:phase,[next]:phase}},
    stocks:keyed(()=>({source:'합성 가격·시가 수량',basis:{kind:'raw',id:'synthetic',
      actions:{source:'합성 기업행사',complete:true,from:prior,through:next,events:[]}},
      intraday:[{at:stamp(day,'10:00'),closeAt:stamp(day,'10:30'),open:10000,close:10000,openVolume:1000,...marks}],
      daily:[daily(prior,10000,10000),daily(day,10000,11500),daily(next,11500,11500)]}))};
}

const file=name=>fileURLToPath(new URL('../scripts/'+name+'.mjs',import.meta.url));
const buildClock=iso=>'data:text/javascript,'+encodeURIComponent(
  'const D=Date, t='+JSON.stringify(iso)+'; globalThis.Date=class extends D {'+
  'constructor(...args){super(...(args.length?args:[t]));} static now(){return D.parse(t);}};'+
  'globalThis.fetch=()=>{throw Error("Unexpected network request in synthetic regression");};');

test('offline manual claim archives two unchanged decisions; only the preserved alternative can be scored',async t=>{
  const root=await mkdtemp(join(tmpdir(),'stock-hold-audit-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const kr=join(root,'kr'), ledgerDir=join(kr,'decisions'), holdings=join(kr,'positions.json');
  const raw=join(root,'packet.json'), result=join(root,'result.json'), evidence=join(root,'audit-evidence.json');
  const put=(path,data)=>writeFile(path,JSON.stringify(data));
  const env={MARKET_DESK_DIR:root,...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})};
  const run=(script,iso,...args)=>spawnSync(process.execPath,['--import',buildClock(iso),file(script),...args],
    {encoding:'utf8',env,timeout:10000});
  const desk=(...args)=>run('desktop-check',recordedAt,...args);
  const audit=(...args)=>readOutput(run('krx-audit',stamp(next,'16:15'),...args));
  function readOutput(cmd){
    assert.ifError(cmd.error);
    assert.equal(cmd.status,0,cmd.stderr);
    return JSON.parse(cmd.stdout);
  }
  const holds=draft.rows.map(row=>({...row,route:'debate',targetBps:row.currentBps,reason:'모의 기존 비중 유지'}));
  await mkdir(kr);
  await Promise.all([put(raw,packet),put(holdings,positions),put(evidence,syntheticPrices()),
    put(join(kr,day+'-usage.json'),{checkedAt:day+'T00:31:00.000Z',sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0})]);

  await put(result,{...draft,rows:holds});
  const unclaimed=desk('--validate',result,raw);
  assert.equal(unclaimed.status,1,unclaimed.stderr);
  assert.match(unclaimed.stderr,/검토권/);
  const claim=readOutput(desk('--claim-daily','full',raw));
  assert.equal(claim.mode,'claimed');
  assert.deepEqual(claim.symbols,symbols);
  assert.equal(claim.screening.evidenceReadyDebates,2);
  const actual=[{...holds[0],auditAlternative:alternative},holds[1]];
  await put(result,{...draft,claimId:claim.claimId,rows:[
    {...actual[0],auditAlternative:{...alternative,origin:priceOrigin(withoutArchive)}},actual[1]]});
  const wrongSource=desk('--validate',result,raw);
  assert.equal(wrongSource.status,1,wrongSource.stderr);
  assert.match(wrongSource.stderr,/비교 대안/);
  assert.deepEqual(await readdir(ledgerDir),[]);

  await put(result,{...draft,claimId:claim.claimId,rows:actual});
  const checked=readOutput(desk('--validate',result,raw));
  const saved=JSON.parse(await readFile(checked.ledger,'utf8'));
  assert.equal(saved.claimId,claim.claimId);
  assert.deepEqual(saved.claimedSymbols,symbols);
  assert.deepEqual(saved.result.rows,actual);
  const {record}=parseFlowImport(saved,{now:Date.parse(recordedAt)});
  assert.equal(record.kind,'ledger');
  assert.equal(record.ledgerAt,recordedAt);
  assert.deepEqual(record.rows.map(row=>[row.symbol,row.ledgerScope,row.nodes]),
    symbols.map(symbol=>[symbol,'decision',['data','saved']]));
  assert.deepEqual(JSON.parse(await readFile(holdings,'utf8')),positions);
  assert.equal(audit().rounds[0].rows[0].afterDecision.code,'evidence-not-provided');

  const scored=audit(evidence), [round]=scored.rounds;
  assert.deepEqual(scored.counts.decisions,{change:0,hold:2,skip:0});
  assert.equal(round.claimId,claim.claimId);
  const [archived,blank]=round.rows;
  assert.equal(archived.symbol,withArchive);
  assert.equal(archived.comparisonBps,alternative.targetBps);
  assert.equal(archived.afterDecision.state,'scored');
  assert.equal(archived.afterDecision.entryAt,day+'T01:00:00.000Z');
  assert.equal(Math.round(archived.afterDecision.alternativeNetBps),1480);
  assert.equal(Math.round(archived.afterDecision.netBps),-1480);
  assert.equal(archived.nextSessionOpen.state,'scored');
  assert.equal(archived.nextSessionOpen.entryAt,next+'T00:00:00.000Z');
  assert.equal(archived.nextSessionOpen.netBps,20);
  assert.equal(blank.symbol,withoutArchive);
  for(const basis of ['afterDecision','nextSessionOpen']){
    assert.deepEqual(blank[basis],{state:'unscored',code:'alternative-not-archived'});
    assert.deepEqual(scored.counts[basis],{scored:1,pending:0,unscored:1});
  }
});
