import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claimKrxBudget} from '../lib/krx-budget-store.js';
import {budgetPlan,krxBudgetId} from '../public/krx-budget.js';
import {krxPortfolioBaseline,planKrxPortfolio} from '../public/krx-sweep.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';

const now=new Date('2026-12-04T00:32:01Z');
const checkedAt='2026-12-04T00:32:00Z',quoteAt='2026-12-04T00:30:00Z';
const usage={checkedAt,sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0};
const names=['100001','100002','100003','100004','100005'];
const [lighter,heavier,newsOnly,positive,unheld]=names;
function fixture(symbols=names) {
  const weights={[lighter]:800,[heavier]:3000,[newsOnly]:2500,[positive]:2200,[unheld]:0};
  const positions=Object.fromEntries(symbols.map(symbol=>[symbol,weights[symbol]]));
  const moves={[lighter]:-.05,[heavier]:-.20,[newsOnly]:null,[positive]:.25,[unheld]:-.29};
  const facts=symbols.map(symbol=>({symbol,fresh:true,move:moves[symbol]}));
  const rows=symbols.map(symbol=>({symbol,route:'urgent',trigger:'price',currentBps:positions[symbol],quoteAt}));
  const news=rows.find(row=>row.symbol===newsOnly);
  if(news) Object.assign(news,{trigger:'news',newsAt:'2026-12-04T00:00:00Z'});
  return {positions,packet:{
    mode:'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    portfolioBaseline:krxPortfolioBaseline(positions,null),facts,
    roundTripCostBps:Object.fromEntries(symbols.map(symbol=>[symbol,25])),
    eventKeys:symbols.map(symbol=>symbol+':price:'+quoteAt),
    daily:symbols.map(symbol=>({symbol,sessions:25})),
    draft:{version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt,rows},
  }};
}

test('urgent shortlist reserves a 6% exposure hit before 0.4%, independent of quote input order',()=>{
  const {packet}=fixture();
  const expected=[heavier,lighter,newsOnly,positive,unheld];
  for(const rows of [packet.draft.rows,[...packet.draft.rows].reverse()]){
    packet.draft.rows=rows;
    const result=planKrxPortfolio(packet,now);
    assert.equal(result.sweep.complete,true);
    assert.deepEqual(result.urgent,expected);
    assert.deepEqual(result.ordinary,[]);
    assert.deepEqual(budgetPlan(packet,usage,now,'urgent',{automatic:true}).symbols,[heavier]);
    assert.deepEqual(budgetPlan(packet,usage,now,'urgent',{automatic:true,excludedSymbols:[heavier]}).symbols,[lighter]);
  }
});

test('fresh carried and opening price shocks rank normally, but an old shock or malformed loss cannot inflate a news flag',()=>{
  const {packet}=fixture();
  const heavierFact=packet.facts.find(f=>f.symbol===heavier);
  heavierFact.move=.03;
  const newsFact=packet.facts.find(f=>f.symbol===newsOnly);
  newsFact.move=-1.5;
  newsFact.priceShock={move:-.9,at:'2026-12-03T06:00:00Z'};
  for(const kind of ['opening-gap','carried']){
    heavierFact.priceShock={kind,move:-.2,at:'2026-12-04T00:00:00Z'};
    assert.deepEqual(planKrxPortfolio(packet,now).urgent.slice(0,2),[heavier,lighter]);
  }
  heavierFact.priceShock.at='2026-12-04T00:31:00Z';
  assert.equal(planKrxPortfolio(packet,now).urgent[0],lighter);
  newsFact.priceShock={move:Infinity,at:quoteAt};
  assert.equal(planKrxPortfolio(packet,now).urgent[0],lighter);
});

test('paper exposure uses verified basket weights, and ties have stable ticker order',()=>{
  const {packet}=fixture([heavier,lighter]);
  packet.draft.rows.forEach(row=>{row.currentBps=null;});
  packet.paperBasket={holdings:[{symbol:heavier,paperBps:800},{symbol:lighter,paperBps:800}]};
  packet.portfolioBaseline=krxPortfolioBaseline(null,packet.paperBasket);
  assert.deepEqual(planKrxPortfolio(packet,now).urgent,[heavier,lighter]);
  packet.facts[0].move=packet.facts[1].move;
  assert.deepEqual(planKrxPortfolio(packet,now).urgent,[lighter,heavier]);
  packet.paperBasket.holdings[1].paperBps=null;
  assert.deepEqual(planKrxPortfolio(packet,now).urgent,[heavier,lighter]);
});

test('real automatic budget claim saves only the higher exposure and its own urgent signal',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'stock-urgent-ranking-'));
  const {packet,positions}=fixture([lighter,heavier]);
  const day='2026-12-04';
  try {
    await Promise.all([
      writeFile(join(folder,day+'-usage.json'),JSON.stringify(usage)),
      writeFile(join(folder,'positions.json'),JSON.stringify(positions)),
    ]);
    const receipt=await claimKrxBudget(folder,JSON.stringify(packet),'urgent',now,
      {automatic:true,trackExecution:true});
    assert.equal(receipt.mode,'claimed');
    assert.deepEqual(receipt.symbols,[heavier]);
    const slot=Math.floor(+now/krxBarMs);
    const persisted=JSON.parse(await readFile(join(folder,day,'claims',slot+'-1.json'),'utf8'));
    assert.deepEqual(persisted.symbols,[heavier]);
    assert.deepEqual(persisted.signalKeys,[heavier+':price:'+quoteAt]);
  } finally {await rm(folder,{recursive:true,force:true});}
});
