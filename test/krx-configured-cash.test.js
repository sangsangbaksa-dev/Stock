import {krxEntryPolicy} from '../lib/krx-universe.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {budgetPlan,krxBudgetId} from '../public/krx-budget.js';
import {krxPortfolioBaseline,planKrxPortfolio} from '../public/krx-sweep.js';
import {krxBarMs,krxReviewPolicy,priceOrigin} from '../public/trade-case.js';
import {matchesInstalledHoldings} from '../lib/krx-budget-store.js';
import {createHash} from 'node:crypto';
import {prepareKrxScaleApproval,saveKrxScaleApproval} from '../lib/krx-manual-proof.js';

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
