import test from 'node:test';
import assert from 'node:assert/strict';
import {runComparison} from '../public/comparison.js';
import {replayKrxBasket} from '../lib/krx-paper-replay.js';
const stamp=(day,clock)=>'2026-12-'+day+'T'+clock+':00+09:00', a='005930';
const quote=(openVolume=100_000,open=10000)=>({open,close:open,openVolume,halted:false,corporateAction:false});
const frame=(day,clock,quotes,more={})=>({at:stamp(day,clock),quotes,...more});
const input=(symbols,frames,extra={})=>({symbols,frames,source:'synthetic',initialKrw:50_000_000,feeBps:10,slippageBps:0,
  sellTaxBps:Object.fromEntries(symbols.map(s=>[s,10])),participationBps:100,...extra});
const run=f=>runComparison(f,f.symbols,true);
const snapshot=(day,clock,symbol=a)=>({observedAt:stamp(day,clock),universeAsOf:stamp(day,'08:00'),
  holdings:[{symbol,sector:'검증용 업종',paperBps:800}]});
const local=f=>replayKrxBasket({...f,snapshots:[snapshot('04','08:30')],
  frames:f.frames.map(row=>({...row,closeAt:new Date(Date.parse(row.at)+1800000).toISOString()}))});

test('KRX browser and local replay never fill on zero, unknown, or unverified opening liquidity',()=>{
  for(const print of [quote(0),quote(null),{...quote(),halted:true},{...quote(),corporateAction:undefined}]){
    const f=input([a],[frame('04','09:00',{[a]:print})]);
    const result=run(f);
    assert.equal(result.strategies.ai.fills.length,0);
    assert.deepEqual(result.strategies.ai.positions,{});
    assert.equal(result.strategies.ai.equity,50_000_000);
  }
  const f=input([a],[frame('04','09:00',{[a]:quote(0)})]);
  assert.equal(local(f).strategy.fills,0);
  const priceOnly={...f,participationBps:undefined,frames:[{at:f.frames[0].at,open:{[a]:10000},close:{[a]:11000}}]};
  assert.equal(run(priceOnly).strategies.ai.equity,50_000_000);
  assert.equal(run(priceOnly).liquidityConfigured,false);
});

test('shared participation integer fills reconcile shares, sale quantity, cash, fees and live audit fields',()=>{
  const f=input([a],[frame('04','09:00',{[a]:quote(300)})],{slippageBps:15});
  const web=run(f), terminal=local(f);
  const expected={symbol:a,side:'buy',units:3,price:10015,referencePrice:10000,fee:31,tax:0,
    slippage:45,cost:76,gross:30045,at:new Date(f.frames[0].at).toISOString(),reason:'initial'};
  for(const item of [web.strategies.ai.fills[0],terminal.strategy.fillRecords[0]]){
    const {decisionAt,...trade}=item;
    assert.deepEqual(trade,expected);
  }
  assert.equal(web.strategies.ai.positions[a].units,3);
  assert.equal(web.initialStatus,'partial');
  assert.equal(web.strategies.ai.cash,50_000_000-expected.gross-expected.fee);
  assert.equal(web.strategies.ai.equity,web.strategies.ai.cash+web.strategies.ai.positions[a].units*expected.referencePrice);
  assert.equal(terminal.strategy.cashKrw,web.strategies.ai.cash);
  assert.equal(terminal.strategy.costKrw,web.strategies.ai.cost);

  const f2=input([a],[
    frame('04','09:00',{[a]:quote()}, {decidedAt:stamp('04','09:31'),ai:{[a]:0}}),
    frame('04','10:00',{[a]:quote(50_000)}),
  ],{slippageBps:15});
  const {ai}=run(f2).strategies;
  const [buy,sell]=ai.fills;
  assert.equal(sell.side,'sell');
  assert.equal(sell.units,buy.units);
  assert.ok(sell.tax>0);
  assert.equal(ai.cash,50_000_000-buy.gross-buy.fee+sell.gross-sell.fee-sell.tax);
  assert.deepEqual(ai.positions,{});
});

test('Friday plans expire identically with or without missing quotations; explicit shifted session is enforced',()=>{
  const first=frame('04','14:00',{[a]:quote()}, {decidedAt:stamp('04','14:31'),ai:{[a]:0}});
  const blocked=frame('04','15:00',{[a]:quote(0)});
  const monday=frame('07','09:00',{[a]:quote()});
  for(const tape of [[first,blocked,monday],[first,monday]]){
    const web=run(input([a],tape));
    assert.equal(web.appliedRounds,0);
    assert.equal(web.expiredRounds,1);
    assert.equal(web.strategies.ai.fills.length,1);
    const localInput=input([a],tape);
    localInput.snapshots=[snapshot('04','14:31')];
    localInput.frames=tape.map(r=>({...r,closeAt:new Date(Date.parse(r.at)+1800000).toISOString()}));
    const terminal=replayKrxBasket(localInput);
    assert.equal(terminal.strategy.fills,0);
    assert.equal(terminal.strategy.expiredRounds,1);
  }
  const calendar={'2026-12-04':{open:'10:00',close:'13:00'}};
  const r=run(input([a],[frame('04','09:00',{[a]:quote()}),frame('04','10:00',{[a]:quote()})],{calendar}));
  assert.equal(r.strategies.ai.fills[0].at,new Date(stamp('04','10:00')).toISOString());
});

test('1–10 symbols retain starting weights/cash and a marked explicit empty strategy is supported',()=>{
  const symbols=Array.from({length:9},(_,i)=>String(100000+i));
  const quotes=Object.fromEntries(symbols.map(s=>[s,quote()]));
  const weighted=run(input(symbols,[frame('04','09:00',quotes)],{initialWeights:{[symbols[0]]:1500}}));
  assert.equal(weighted.symbolCount,9);
  assert.deepEqual(Object.keys(weighted.strategies.equal.positions),[symbols[0]]);
  assert.ok(weighted.strategies.equal.cash>42_000_000);
  const cash=run(input([],[frame('04','09:00',{})],{initialWeights:{}}));
  assert.equal(cash.initialStatus,'cash');
  assert.equal(cash.strategies.ai.cash,50_000_000);
  assert.equal(cash.strategies.ai.fills.length,0);
});

test('local replay accepts an explicitly empty recorded allocation without marking a share fill',()=>{
  const f=input([],[frame('04','09:00',{})]);
  const snapshotCash={...snapshot('04','08:30'),holdings:[]};
  const replay=replayKrxBasket({...f,snapshots:[snapshotCash],frames:[{...f.frames[0],closeAt:stamp('04','09:30')}]});
  assert.equal(replay.strategy.fills,0);
  assert.equal(replay.baseline.cashKrw,50_000_000);
  assert.equal(replay.latestAligned.differenceKrw,0);
});

test('auditable synchronized intrabar marks expose a sampled drop hidden from all closes',()=>{
  const bars=[frame('04','09:00',{[a]:quote()}),frame('04','09:30',{[a]:quote()})];
  const simple=input([a],bars,{feeBps:0});
  const samples=[{at:stamp('04','09:15'),close:{[a]:5000}},{at:stamp('04','09:45'),close:{[a]:10000}}];
  const r=run({...simple,intrabar:{source:'synthetic supervised sample',intervalMinutes:15,samples}});
  assert.equal(r.strategies.ai.drawdown,0);
  assert.ok(Math.abs(r.strategies.ai.intrabarDrawdown-.04)<1e-10);
  assert.deepEqual(r.intrabar,{status:'observed',intervalMinutes:15,observed:2,expected:2,openingObserved:1,openingUnverified:0,postFillOpeningObserved:1,postFillOpeningUnverified:0});
  assert.equal(run(simple).strategies.ai.intrabarDrawdown,null);
  for(const invalid of [samples.slice(0,1),[samples[0],samples[0]], [samples[0],{...samples[1],close:{}}], [samples[0],{...samples[1],at:stamp('04','09:46')}]]){
    const fail=run({...simple,intrabar:{source:'synthetic',intervalMinutes:15,samples:invalid}});
    assert.equal(fail.intrabar.status,'incomplete');
    assert.equal(fail.strategies.ai.intrabarDrawdown,null);
    assert.equal(fail.strategies.ai.drawdown,0);
  }
});

test('sampled intrabar drawdown includes known transaction costs before a rebound',()=>{
 const f=input([a],[frame('24','09:00',{[a]:{...quote(),close:11000}})],{
   initialKrw:1000000,initialWeights:{[a]:2000},feeBps:2,slippageBps:10,sellTaxBps:{[a]:20},
   intrabar:{source:'synthetic',intervalMinutes:15,samples:[{at:stamp('24','09:15'),close:{[a]:11000}}]}
 });
 const r=run(f),b=r.strategies.ai;
 assert.equal(r.initialStatus,'filled');assert.equal(b.cost,241);assert.equal(b.drawdown,0);
 assert.ok(Math.abs(b.intrabarDrawdown-241/1000000)<1e-10);
 assert.equal(r.intrabar.postFillOpeningObserved,1);
 assert.equal(r.intrabar.postFillOpeningUnverified,0);
});
test('post-fill open marks include an opening sale to cash before later marks',()=>{
 const f=input([a],[frame('24','09:00',{[a]:quote()},{decidedAt:stamp('24','09:31'),ai:{[a]:0}}),
 frame('24','09:30',{[a]:quote()}),frame('24','10:00',{[a]:{...quote(),close:11000}})],{
   initialKrw:1000000,initialWeights:{[a]:2000},feeBps:2,slippageBps:0,sellTaxBps:{[a]:20},
   intrabar:{source:'synthetic',intervalMinutes:15,samples:['09:15','09:45','10:15'].map(clock=>({at:stamp('24',clock),close:{[a]:10000}}))}
 });
 const r=run(f),b=r.strategies.ai;
 assert.equal(b.fills.at(-1).side,'sell');assert.equal(r.intrabar.postFillOpeningObserved,2);
 assert.ok(Math.abs(b.intrabarDrawdown-b.cost/1000000)<1e-10);
});
test('a corporate action in only the optional peer does not freeze the main or fixed paper accounts',()=>{
  const b='000660';
  const pair={decidedAt:stamp('04','09:31'),ai:{[a]:800,[b]:0},noDebate:{[a]:0,[b]:800},isolated:true};
  const r=run(input([a,b],[
    frame('04','09:00',{[a]:quote(),[b]:quote()},pair),
    frame('04','10:00',{[a]:quote(),[b]:quote()}),
    frame('04','10:30',{[a]:quote(100_000,12000),[b]:{...quote(),corporateAction:true}}),
    frame('04','11:00',{[a]:quote(100_000,13000)}),
  ],{initialWeights:{[a]:800}}));
  assert.equal(r.halted,false);
  assert.equal(r.peerUnavailable,'corporate-action');
  assert.equal(r.strategies.noDebate,undefined);
  assert.equal(r.asOf,new Date(stamp('04','11:30')).toISOString());
  assert.equal(r.observations,4);
  assert.ok(r.strategies.ai.equity>50_000_000);
});

test('when the optional peer is dropped in a frame, its missing close does not invalidate primary marks',()=>{
  const b='000660';
  const r=run(input([a,b],[
    frame('04','09:00',{[a]:quote(),[b]:quote()},
      {decidedAt:stamp('04','09:31'),ai:{[a]:800,[b]:0},noDebate:{[a]:0,[b]:800},isolated:true}),
    frame('04','10:00',{[a]:quote(),[b]:quote()},
      {decidedAt:stamp('04','10:31'),ai:{[a]:900,[b]:0}}),
    frame('04','11:00',{[a]:quote()})
  ],{initialWeights:{[a]:800}}));
  assert.equal(r.appliedRounds,2);
  assert.equal(r.strategies.noDebate,undefined);
  assert.equal(r.asOf,new Date(stamp('04','11:30')).toISOString());
  assert.equal(r.strategies.ai.valuationCurrent,true);
  assert.equal(r.unmarkedFrames,0);
});

test('a confirmed corporate action in either required paper book still freezes primary comparison',()=>{
  const r=run(input([a],[
    frame('04','09:00',{[a]:quote()}),
    frame('04','09:30',{[a]:{...quote(),corporateAction:true}}),
    frame('04','10:00',{[a]:quote()})
  ]));
  assert.equal(r.halted,true);
  assert.equal(r.asOf,new Date(stamp('04','09:30')).toISOString());
});

test('KRX web comparison refuses a rollover input for a frame or model decision',()=>{
  const from=input([a],[frame('04','09:00',{[a]:quote()})]);
  from.frames[0].at='2026-02-30T09:00:00+09:00';
  assert.throws(()=>run(from),/시계|시세.*시간순/);
  from.frames[0].at='2026-03-02T09:00:00+09:00';
  from.frames[0].decidedAt='2026-02-30T09:31:00+09:00';
  from.frames[0].ai={[a]:0};
  assert.throws(()=>run(from),/판정 시각/);
});

test('paper replay identifies a slippage cost equivalent without claiming an executable print',()=>{
  const f=input([a],[frame('04','09:00',{[a]:quote(100_000,13_000)})],{slippageBps:15});
  const report=local(f);
  assert.deepEqual(report.fillPriceBasis,{price:'slippage-adjusted-cost-equivalent',referencePrice:'input-opening-print',actualExecution:false});
  const fill=report.strategy.fillRecords[0];
  assert.equal(fill.referencePrice,13_000);
  assert.equal(fill.price,13_020);
  assert.equal(run(f).strategies.ai.fills[0].price,fill.price);
  assert.equal(report.strategy.reconciled,true);
});

test('sampled intrabar drawdown includes a verified opening print on pre-trade holdings',()=>{
  const unchanged=quote(), gap={...quote(),open:7500};
  const prices=[
    frame('04','09:00',{[a]:unchanged}),
    frame('04','09:30',{[a]:unchanged},{decidedAt:stamp('04','10:00'),ai:{[a]:0}}),
    frame('04','10:00',{[a]:unchanged}),
    frame('04','10:30',{[a]:gap}),
  ];
  const intrabar={source:'synthetic',intervalMinutes:15,samples:['09:15','09:45','10:15','10:45'].map(clock=>
    ({at:stamp('04',clock),close:{[a]:10000}}))};
  const f=input([a],prices,{feeBps:0,sellTaxBps:{[a]:0},intrabar});
  const r=run(f);
  assert.equal(r.strategies.ai.fills.at(-1).side,'sell');
  assert.equal(r.strategies.equal.drawdown,0,'the buy-and-hold 30 minute closes miss the drop');
  assert.ok(Math.abs(r.strategies.equal.intrabarDrawdown-.02)<1e-10);
  assert.ok(Math.abs(r.strategies.ai.intrabarDrawdown-.02)<1e-10,'the gap applies before selling');
  assert.equal(r.intrabar.openingObserved,3);
  f.frames[3].quotes[a]={...gap,openVolume:null};
  const missing=run(f);
  assert.equal(missing.intrabar.openingObserved,2);
  assert.equal(missing.intrabar.openingUnverified,1);
  assert.equal(missing.strategies.ai.intrabarDrawdown,0,'no price is invented for the unverified open');
});

test('KRX large but valid gross uses exact won rounding and cash reconciliation',()=>{
 const symbol='900001',capital=999999999997;
 const f=input([symbol],[
  frame('24','09:00',{[symbol]:quote(3000000000000,1)},{decidedAt:stamp('24','09:31'),ai:{[symbol]:0}}),
  frame('24','09:30',{[symbol]:quote(3000000000000,1)}),
  frame('24','10:00',{[symbol]:quote(3000000000000,10010)})
 ],{initialKrw:capital,initialWeights:{[symbol]:3000},feeBps:999,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:1000});
 const {ai}=run(f).strategies,[buy,sell]=ai.fills;
 // The largest exact whole-share buy that also fits the post-fee 30% cap.
 const count=BigInt(buy.units),cost=n=>(n*999n+9999n)/10000n;
 assert.ok(count*10000n<=(BigInt(capital)-cost(count))*3000n);
 assert.ok((count+1n)*10000n>(BigInt(capital)-cost(count+1n))*3000n);
 assert.equal(BigInt(buy.fee),cost(count));assert.equal(BigInt(sell.gross),count*10010n);
 const exactFee=(BigInt(sell.gross)*999n+9999n)/10000n;
 assert.equal(BigInt(sell.fee),exactFee);
 assert.equal(BigInt(ai.cash),BigInt(capital)-BigInt(buy.gross)-BigInt(buy.fee)+BigInt(sell.gross)-exactFee);
 assert.equal(ai.reconciled,true);assert.equal(ai.equity,ai.cash);
});

test('KRX rebalance exceeding exact ledger range never mutates an earlier successful fill',async()=>{
 const {rebalanceKrxPaper}=await import('../public/krx-paper-execution.js');
 const book={cash:100000,positions:new Map([['A',1],['B',1]]),marks:new Map([['A',10000],['B',10000]]),
  notional:Number.MAX_SAFE_INTEGER-15000,cost:0,fills:[]};
 const before=structuredClone(book);
 assert.throws(()=>rebalanceKrxPaper(book,new Map([['A',0],['B',0]]),{open:Date.parse(stamp('24','09:00')),quotes:{A:quote(),B:quote()}},
 {participationBps:100,feeBps:10,slippageBps:0,sellTaxBps:{A:0,B:0}}),/정수 원화 계산 범위/);
 assert.deepEqual(book,before);
});

test('KRX fixed 30 minute browser comparison rejects off-grid imported prints and chart points',async()=>{
 const {readSiteFile,priceSeries}=await import('../public/site-data.js');
 const symbol='000001',now=new Date('2026-12-24T02:00:00Z');
 const q={open:10000,close:10000,openVolume:100000,halted:false,corporateAction:false};
 const tape=(t1,t2)=>[{at:t1,quotes:{[symbol]:q}},{at:t2,quotes:{[symbol]:{...q,close:15000}}}];
 const source=frames=>({market:'KRX',version:1,state:'complete',checkedAt:'2026-12-24T01:01:00Z',
 rows:[{symbol,route:'skip',currentBps:800,quoteAt:'2026-12-24T01:01:00Z'}],
 comparison:{symbols:[symbol],initialKrw:1_000_000,initialWeights:{[symbol]:800},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames}});
 for(const shifted of [tape('2026-12-24T00:01:00Z','2026-12-24T00:31:00Z'),tape('2026-12-24T00:00:01Z','2026-12-24T00:30:01Z')]){
  const raw=source(shifted);
  assert.throws(()=>run(raw.comparison),/30분봉/);assert.throws(()=>readSiteFile(raw,{now}),/30분봉/);
  assert.deepEqual(priceSeries(shifted,symbol),[]);
 }
 const good=source(tape('2026-12-24T00:00:00Z','2026-12-24T00:30:00Z'));
 assert.equal(run(good.comparison).strategies.ai.equity,1_040_000);
 assert.equal(readSiteFile(good,{now}).valued,true);assert.equal(priceSeries(good.comparison.frames,symbol).length,2);
 const malformed={...good.comparison,calendar:{'2026-12-24':{open:'09:01',close:'15:30'}}};
 const invalid=run(malformed);assert.equal(invalid.strategies.ai.fills.length,0);assert.equal(invalid.strategies.ai.equity,null);
 assert.deepEqual(priceSeries(malformed.frames,symbol,malformed.calendar),[]);
 const delayed={...good.comparison,frames:tape('2026-12-24T01:00:00Z','2026-12-24T01:30:00Z'),calendar:{'2026-12-24':{open:'10:00',close:'15:30'}}};
 assert.equal(run(delayed).strategies.ai.fills[0].at,'2026-12-24T01:00:00.000Z');
});

test('post-cost position and known sector caps hold even on flat opening prints and sequential buys',async()=>{
 const {readSiteFile}=await import('../public/site-data.js');
 const a='000001',b='000002',c='000003',stamp='2026-12-24T00:00:00Z',q=quote();
 const build=(symbols,weights,feeBps=2,slippageBps=10)=>({symbols,initialKrw:1_000_000,initialWeights:weights,feeBps,slippageBps,sellTaxBps:Object.fromEntries(symbols.map(s=>[s,20])),participationBps:100,frames:[{at:stamp,quotes:Object.fromEntries(symbols.map(s=>[s,q]))}]});
 const single=build([a],{[a]:3000});
 const r=runComparison(single,[a],true);assert.equal(r.initialStatus,'partial');assert.equal(r.strategies.ai.positions[a].units,29);assert.ok(r.strategies.ai.positions[a].units*10000*10000<=r.strategies.ai.equity*3000);
 const noCost=runComparison(build([a],{[a]:3000},0,0),[a],true);assert.equal(noCost.initialStatus,'filled');assert.equal(noCost.strategies.ai.positions[a].units,30);
 const multiple=build([a,b,c],{[a]:1500,[b]:1500,[c]:3000});
 const groups=new Map([[a,'code:261'],[b,'code:261'],[c,'code:650']]);
 const m=runComparison(multiple,[a,b,c],true,groups).strategies.ai;
 assert.ok(((m.positions[a]?.units||0)+(m.positions[b]?.units||0))*10000*10000<=m.equity*3000);
 assert.ok((m.positions[c]?.units||0)*10000*10000<=m.equity*3000);assert.equal(m.reconciled,true);assert.ok(m.cash>=200000);
 const raw={market:'KRX',version:1,state:'complete',checkedAt:'2026-12-24T00:30:00Z',rows:[a,b,c].map((symbol,i)=>({symbol,route:'skip',currentBps:[1500,1500,3000][i],quoteAt:stamp,sector:['반도체','반도체 제조업','보험'][i],sectorCode:['261','261','650'][i],sectorSource:'KRX KIND'})),comparison:multiple};
 const view=readSiteFile(raw,{now:new Date('2026-12-24T01:00:00Z')});
 assert.ok(view.holdings.filter(h=>[a,b].includes(h.symbol)).reduce((n,h)=>n+h.value,0)*10000<=view.equity*3000);
});
