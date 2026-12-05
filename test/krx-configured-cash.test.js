import {krxEntryPolicy} from '../lib/krx-universe.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {budgetPlan,krxBudgetId} from '../public/krx-budget.js';
import {krxPortfolioBaseline,planKrxPortfolio} from '../public/krx-sweep.js';
import {krxBarMs,krxReviewPolicy,priceOrigin} from '../public/trade-case.js';
import {matchesInstalledHoldings} from '../lib/krx-budget-store.js';
import {createHash} from 'node:crypto';
import {pinKrxIndependentEvidence,prepareKrxScaleApproval,saveKrxScaleApproval} from '../lib/krx-manual-proof.js';

const symbol='005930', day='2026-12-04', checkedAt=day+'T00:32:00.000Z', now=new Date(day+'T00:32:01.000Z');
const usage={checkedAt,sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0};
function packet(positions){
  const paperBasket={holdings:[{symbol,paperBps:800}]};
  return {mode:'full',budgetPolicy:krxBudgetId,reviewPolicy:krxReviewPolicy,
    portfolioBaseline:krxPortfolioBaseline(positions,paperBasket),paperBasket,review:[symbol],
    universe:{dates:{KOSPI:day}},entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}},
    facts:[{symbol,fresh:true,move:.02}],daily:[{symbol,sessions:25}],
    roundTripCostBps:{[symbol]:20},priceEvidenceIds:{[symbol]:priceOrigin(symbol)},
    draft:{market:'KRX',version:1,reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,
      nextAt:null,rows:[{symbol,currentBps:positions==null?null:0,route:'skip',quoteAt:day+'T00:30:00.000Z',sector:'대표 업종',listingMarket:'KOSPI',sources:[]}]},
  };
}
test('empty or all-zero configured positions are checked cash, not unknown reference holdings',()=>{
  for(const positions of [{},{[symbol]:0}]){
    const p=packet(positions),{sweep,debate}=planKrxPortfolio(p,now);
    assert.deepEqual(p.portfolioBaseline,{version:1,source:'configured',symbols:[]});
    assert.deepEqual([sweep.allCash,sweep.complete,sweep.expected,sweep.verified],[true,true,0,0]);
    assert.deepEqual(debate,[symbol]);
    assert.deepEqual(budgetPlan(p,usage,now,'full').symbols,[symbol]);
  }
  const paper=packet(null), result=planKrxPortfolio(paper,now);
  assert.equal(result.sweep.source,'paper');
  assert.equal(result.sweep.allCash,undefined);
  assert.deepEqual([result.sweep.expected,result.sweep.verified],[1,1]);
  assert.throws(()=>krxPortfolioBaseline({typo:0},paper.paperBasket),/positions.json/);
});
test('an empty roster cannot waive account identity or a candidate evidence guard',()=>{
  const broken=[
    p=>{p.draft.rows[0].currentBps=null;},
    p=>{p.portfolioBaseline.symbols=['x'];},
    p=>{p.draft.rows=[];},
    p=>{p.draft.state='error';},
  ];
  for(const breakCase of broken){
    const p=packet({});
    breakCase(p);
    assert.equal(planKrxPortfolio(p,now).sweep.complete,false);
  }
  assert.equal(planKrxPortfolio(packet({}),new Date(+now+krxBarMs)).sweep.complete,false);
  for(const breakCase of [
    p=>{p.draft.rows[0].quoteAt=null;},
    p=>{p.facts[0].fresh=false;},
    p=>{p.daily[0].sessions=19;},
    p=>{p.roundTripCostBps[symbol]=0;},
    p=>{p.facts[0].move=0;},
  ]){
    const p=packet({});
    breakCase(p);
    assert.deepEqual(planKrxPortfolio(p,now).debate,[]);
    assert.deepEqual(budgetPlan(p,usage,now,'full').symbols,[]);
  }
});

const cli=fileURLToPath(new URL('../scripts/desktop-check.mjs',import.meta.url));
const clock='data:text/javascript,'+encodeURIComponent(
  'const RealDate=Date; const instant='+JSON.stringify(now.toISOString())+
  '; globalThis.Date=class Date extends RealDate {constructor(...args){super(...(args.length?args:[instant]));}static now(){return RealDate.parse(instant);}};');
test('real claim and validation CLI require installed cash, fresh evidence, cost and independent jury for a paper entry',async t=>{
  const root=await mkdtemp(join(tmpdir(),'stock-cash-sweep-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const scope=join(root,'kr'),positions=join(scope,'positions.json'),source=join(root,'packet.json'),output=join(root,'result.json');
  const p=packet({}), filingId='20261204000001';
  const independentId='krx:opendart:'+filingId;
  p.independentEvidence={[symbol]:[{id:independentId,source:'OpenDART',filingId,symbol,publishedDate:day,
    observedAt:day+'T00:00:00.000Z',title:'예시 공시',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]};
  const put=(path,data)=>writeFile(path,JSON.stringify(data));
  const run=(...args)=>spawnSync(process.execPath,['--import',clock,cli,...args],
    {encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:root}});
  const claim=()=>run('--claim-daily','full',source);
  const validate=()=>run('--validate',output,source);
  const target={...p.draft.rows[0],route:'debate',targetBps:500,reason:'검증된 모의 근거',
    invalidate:'완료 시세 재검증',tradeCase:{horizonSessions:5,roundTripCostBps:20,grossEdgeBps:40,basis:'사전 비교'},
    evidenceBasis:{priceId:priceOrigin(symbol),independentId,support:'공시에 기재된 모의 평가 근거'},
    votes:['증거','위험'].map(voter=>({voter,action:'buy',origins:[priceOrigin(symbol)]}))};
  const result={...p.draft,rows:[target]};
  await mkdir(scope);
  await put(join(scope,day+'-usage.json'),usage);
  await put(source,p);
  await put(output,result);
  await assert.rejects(readFile(positions),{code:'ENOENT'});
  assert.equal(await matchesInstalledHoldings(scope,packet(null)),true);
  assert.equal(JSON.parse(claim().stdout).mode,'observe');
  await put(positions,null);
  assert.equal(await matchesInstalledHoldings(scope,packet(null)),false);
  assert.equal(JSON.parse(claim().stdout).mode,'observe');
  await put(positions,{[symbol]:0});
  assert.equal(await matchesInstalledHoldings(scope,packet(null)),false);
  assert.match(validate().stderr,/검토권/);
  const accepted=claim();
  assert.equal(accepted.status,0,accepted.stderr);
  assert.deepEqual(JSON.parse(accepted.stdout).symbols,[symbol]);

  await put(output,{...result,rows:[{...target,votes:[target.votes[0]]}]});
  assert.match(validate().stderr,/독립 배심/);
  await put(output,{...result,rows:[{...target,tradeCase:{...target.tradeCase,roundTripCostBps:21}}]});
  assert.match(validate().stderr,/사전 설정된/);
  await put(output,result);
  await rm(positions);
  assert.match(validate().stderr,/전체 보유 목록/);
  await put(positions,{[symbol]:100});
  assert.match(validate().stderr,/전체 보유 목록/);
  await put(positions,{});
  assert.match(validate().stderr,/범위를 벗어났거나 승인이 없습니다/);
  const claimId=JSON.parse(accepted.stdout).claimId;
  const packetRaw=JSON.stringify(p),packetHash=createHash('sha256').update(packetRaw).digest('hex');
  const receipt={claimId,packetHash,claimedSymbols:[symbol]};
  await saveKrxScaleApproval(scope,prepareKrxScaleApproval(packetRaw,
    {claimId,symbol,minTargetBps:500,maxTargetBps:500,reviewNote:'독립 위험 검토 후 본인 확인'},receipt,now));
  const recorded=validate();
  assert.equal(recorded.status,0,recorded.stderr);
  const ledger=JSON.parse(await readFile(JSON.parse(recorded.stdout).ledger,'utf8'));
  assert.equal(ledger.result.rows[0].targetBps,500);
  assert.deepEqual(JSON.parse(await readFile(positions,'utf8')),{});
});
test('urgent review remains observation-only for a fully cash configured paper portfolio',async t=>{
  const root=await mkdtemp(join(tmpdir(),'stock-cash-urgent-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const scope=join(root,'kr'), source=join(root,'packet.json'), output=join(root,'result.json');
  const p=packet({});
  const [row]=p.draft.rows;
  row.route='urgent';row.trigger='price';p.mode='urgent';
  const run=(...args)=>spawnSync(process.execPath,['--import',clock,cli,...args],
    {encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:root}});
  await mkdir(scope);
  await writeFile(join(scope,'positions.json'),'{}');
  await writeFile(join(scope,day+'-usage.json'),JSON.stringify(usage));
  await writeFile(source,JSON.stringify(p));
  const claim=run('--claim-daily','urgent',source);
  assert.equal(claim.status,0,claim.stderr);
  assert.deepEqual(JSON.parse(claim.stdout).symbols,[symbol]);
  assert.equal(run('--start-urgent',JSON.parse(claim.stdout).claimId,source).status,0);
  const target={...row,targetBps:500,reason:'모의 근거',invalidate:'새 자료',
    tradeCase:{horizonSessions:5,roundTripCostBps:20,grossEdgeBps:40,basis:'사전 비교'},
    riskReview:{role:'독립 위험',verdict:'allow',origin:priceOrigin(symbol),targetBps:500,note:'확인'}};
  await writeFile(output,JSON.stringify({...p.draft,rows:[target]}));
  const denied=run('--validate',output,source);
  assert.equal(denied.status,1);
  assert.match(denied.stderr,/첫 모의 편입은 일반 수동 검토/);
});

test('paper liquidation is not an account update; fresh confirmed cash can re-enter by ordinary review, never by urgent review',async t=>{
  const root=await mkdtemp(join(tmpdir(),'stock-cash-re-entry-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const scope=join(root,'kr'),installed=join(scope,'positions.json'),input=join(root,'packet.json'),proposal=join(root,'result.json');
  await mkdir(scope);
  const put=(path,data)=>writeFile(path,JSON.stringify(data));
  const read=async path=>JSON.parse(await readFile(path,'utf8'));
  const run=(date,...args)=>{
    const preload='data:text/javascript,'+encodeURIComponent(`
      const D=Date,at=${JSON.stringify(date+'T00:32:01.000Z')};
      globalThis.Date=class extends D{constructor(...a){super(...(a.length?a:[at]));} static now(){return D.parse(at)}};
      globalThis.fetch=()=>{throw Error('Synthetic CLI fixture must not contact external services')};
    `);
    return spawnSync(process.execPath,['--import',preload,cli,...args],{encoding:'utf8',timeout:5000,env:{MARKET_DESK_DIR:root,
      ...(process.platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})}});
  };
  const success=r=>{assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const stage=async(date,weights,urgent=false)=>{
    const p=packet(weights),fictional='9F1234',origin=priceOrigin(fictional);
    const check=date+'T00:32:00.000Z',quote=date+'T00:30:00.000Z',filingId=date.replaceAll('-','')+'999999';
    const currentBps=weights[fictional]??0;
    p.draft.checkedAt=check;
    const row=Object.assign(p.draft.rows[0],{symbol:fictional,quoteAt:quote,currentBps});
    p.paperBasket={holdings:[{symbol:fictional,paperBps:800}]};
    p.review=[fictional];p.universe.dates.KOSPI=date;
    p.entryEligibility={[fictional]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day:date,block:null}};
    p.facts=[{symbol:fictional,fresh:true,move:currentBps?-.025:.025}];p.daily=[{symbol:fictional,sessions:25}];
    p.roundTripCostBps={[fictional]:20};p.priceEvidenceIds={[fictional]:origin};
    const filing={filingId,symbol:fictional,corpCode:'99999999',publishedDate:date,title:'합성 회귀 공시',
      url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId};
    p.independentEvidence=pinKrxIndependentEvidence([row],[{version:1,source:'OpenDART',complete:true,day:date,
      checkedAt:quote,currentMaterial:[filing]}],check);
    const independentId=p.independentEvidence[fictional][0].id;
    const targetBps=currentBps?0:500;
    if(urgent){p.mode='urgent';Object.assign(row,{route:'urgent',trigger:'price'});}
    const decision={...row,route:urgent?'urgent':'debate',targetBps,reason:'합성 판단',invalidate:'합성 근거 변경',
      tradeCase:{horizonSessions:5,roundTripCostBps:20,grossEdgeBps:40,basis:'합성 비교'},
      ...(urgent?{riskReview:{role:'독립 위험',verdict:'allow',origin,targetBps,note:'모의 자료'}}:{
        evidenceBasis:{priceId:origin,independentId,support:'합성 독립 자료'},
        votes:['증거','위험'].map(voter=>({voter,action:currentBps?'sell':'buy',origins:[origin]}))})};
    const raw=JSON.stringify(p);await writeFile(input,raw);
    await put(join(scope,date+'-usage.json'),{...usage,checkedAt:check});
    return {p,decision,raw,fictional};
  };
  const friday='2026-12-04',monday='2026-12-07',tuesday='2026-12-08',held={'9F1234':800};
  const claim=(date,mode='full')=>run(date,'--claim-daily',mode,input);
  const validate=date=>run(date,'--validate',proposal,input);

  await put(installed,held);
  const exit=await stage(friday,held);
  const exitClaim=success(claim(friday));assert.equal(exitClaim.mode,'claimed');
  await put(proposal,{...exit.p.draft,claimId:exitClaim.claimId,rows:[exit.decision]});
  const exitPath=success(validate(friday)).ledger,exitLedger=await read(exitPath);
  assert.deepEqual(exitLedger.result.rows.map(r=>[r.currentBps,r.targetBps]),[[800,0]]);
  assert.deepEqual(await read(installed),held); // A recorded proposal does not install or fill a position.
  const stale=claim(monday);
  assert.equal(stale.status,1);assert.match(stale.stderr,/새 한국장 점검/); // Friday's input cannot authorize Monday.

  const urgent=await stage(monday,{},true);
  assert.equal(success(claim(monday,'urgent')).mode,'observe'); // Still configured as holding.
  await rm(installed);
  assert.equal(success(claim(monday,'urgent')).mode,'observe'); // Missing account is not cash.
  await put(installed,{}); // Independently confirmed paper baseline, not derived from the proposal.
  const emergency=success(claim(monday,'urgent'));assert.equal(emergency.mode,'claimed');
  success(run(monday,'--start-urgent',emergency.claimId,input));
  await put(proposal,{...urgent.p.draft,claimId:emergency.claimId,rows:[urgent.decision]});
  assert.match(validate(monday).stderr,/첫 모의 편입은 일반 수동 검토/);
  const afterRefusal=await readdir(join(scope,'decisions'));
  assert.deepEqual(afterRefusal.filter(name=>name.endsWith('.json')),[basename(exitPath)]);
  assert.ok(afterRefusal.every(name=>name.endsWith('.json')||name==='.decision-lock.sqlite'||/^\.round-.*Z$/.test(name)));

  const entry=await stage(tuesday,{}),entryClaim=success(claim(tuesday));assert.equal(entryClaim.mode,'claimed');
  assert.notEqual(entryClaim.claimId,exitClaim.claimId);
  await put(proposal,{...entry.p.draft,claimId:entryClaim.claimId,rows:[entry.decision]});
  assert.match(validate(tuesday).stderr,/범위를 벗어났거나 승인이 없습니다/);
  const receipt={claimId:entryClaim.claimId,packetHash:createHash('sha256').update(entry.raw).digest('hex'),claimedSymbols:[entry.fictional]};
  await saveKrxScaleApproval(scope,prepareKrxScaleApproval(entry.raw,{
    claimId:receipt.claimId,symbol:entry.fictional,minTargetBps:500,maxTargetBps:500,reviewNote:'합성 독립 위험 승인',
  },receipt,new Date(tuesday+'T00:32:01.000Z')));
  const entryPath=success(validate(tuesday)).ledger;
  assert.deepEqual((await read(entryPath)).result.rows.map(r=>[r.currentBps,r.targetBps]),[[0,500]]);
  assert.notEqual(entryPath,exitPath);assert.deepEqual(await read(exitPath),exitLedger);
  assert.deepEqual(await read(installed),{}); // Re-entry is also only a paper proposal.
});
