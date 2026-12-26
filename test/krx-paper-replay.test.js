import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {replayKrxBasket} from '../lib/krx-paper-replay.js';

const a='005930', b='000660';
const t=(day,clock)=>'2026-12-'+day+'T'+clock+':00+09:00';
const quote=(open=10000,close=open,openVolume=100000)=>({open,close,openVolume,halted:false,corporateAction:false});
const q=(day,quotes,clock='09:00',end='09:30')=>({at:t(day,clock),closeAt:t(day,end),quotes});
const plan=(day,which,clock='08:45')=>({observedAt:t(day,clock),universeAsOf:t(day,'08:30'),
  holdings:which.map(symbol=>({symbol,sector:'반도체',paperBps:800}))});
function fixture() {
  return {source:'synthetic test only',initialKrw:10000000,feeBps:10,slippageBps:10,
    participationBps:100,sellTaxBps:{[a]:20,[b]:30},
    snapshots:[plan('01',[a]),plan('02',[b])],
    frames:[q('01',{[a]:quote()}),q('02',{[a]:quote(10000,9000),[b]:quote(10000,12000)})]};
}
test('replay uses the same entry, then integer-share rotation against fixed holdings and deducts costs',()=>{
  const result=replayKrxBasket(fixture());
  assert.equal(result.strategy.positions[a],undefined);
  assert.ok(result.strategy.positions[b]>0);
  assert.ok(Number.isInteger(result.strategy.positions[b]));
  assert.ok(result.baseline.positions[a]>0);
  assert.ok(result.strategy.cashKrw>=2000000);
  assert.ok(result.strategy.costKrw>result.baseline.costKrw);
  assert.ok(result.latestAligned.differenceKrw>0);
  assert.equal(result.unprocessedSnapshots,0);
});
test('same-minute or future observations do not execute at a known open',()=>{
  const f=fixture();
  f.snapshots=[plan('01',[a],'09:00')];
  f.frames=[q('01',{[a]:quote(10000,20000)}),q('01',{[a]:quote(20000,20000)},'09:30','10:00')];
  const result=replayKrxBasket(f);
  assert.equal(result.baseline.positions[a],40);
  assert.ok(result.baseline.returnPct<0);
  f.snapshots[0].universeAsOf=t('01','09:30');
  assert.throws(()=>replayKrxBasket(f),/당시 저장/);
});
test('opening quantity limits and closing quote omissions remain visible',()=>{
  const f=fixture();
  f.frames[0].quotes[a].openVolume=300;
  f.frames[1].quotes[b].close=null;
  const result=replayKrxBasket(f);
  assert.equal(result.baseline.positions[a],3);
  assert.equal(result.baseline.partialRounds,1);
  assert.equal(result.strategy.unmarkedFrames,1);
  assert.equal(result.latestAligned.at,'2026-12-01T00:30:00.000Z');
});
test('zero or missing opening print never fills; no quote is synthesized from the close',()=>{
  const f=fixture();
  f.frames[0].quotes[a].openVolume=0;
  f.frames[1].quotes[b].openVolume=null;
  const r=replayKrxBasket(f);
  assert.equal(r.strategy.fills,0);
  assert.equal(r.strategy.waitRounds,2);
  assert.equal(r.strategy.expiredRounds,1);
  assert.equal(r.latestAligned,null);
});
test('corporate action halts unadjusted performance; no unknown market orders or assumed zeros',()=>{
  const f=fixture();
  f.frames[1].quotes[a].corporateAction=true;
  assert.ok(replayKrxBasket(f).strategy.paused);
  f.sellTaxBps={};
  assert.throws(()=>replayKrxBasket(f),/매도비용/);
});
test('omitted held quote is an unknown action basis; known price-only gap can recover',()=>{
 const f=fixture();f.snapshots=f.snapshots.slice(0,1);f.frames=[q('01',{[a]:quote()}),q('02',{}),q('02',{[a]:quote(5000,5000)},'09:30','10:00')];
 const missing=replayKrxBasket(f);assert.match(missing.strategy.paused,/기업행사 근거 미확인/);assert.match(missing.baseline.paused,/기업행사 근거 미확인/);assert.equal(missing.strategy.lastMarkedAt,'2026-12-01T00:30:00.000Z');assert.equal(missing.latestAligned.at,'2026-12-01T00:30:00.000Z');
 f.frames[1].quotes[a]={halted:false,corporateAction:false};const resumed=replayKrxBasket(f);assert.equal(resumed.strategy.paused,null);assert.equal(resumed.strategy.lastMarkedAt,'2026-12-02T01:00:00.000Z');assert.ok(resumed.strategy.markedEquityKrw<missing.strategy.markedEquityKrw);
});
test('basket drift with one partially sold ticker does not open a fourth name in its sector',()=>{
  const f=fixture(), c='005380', d='000270';
  f.sellTaxBps[c]=20;f.sellTaxBps[d]=20;
  f.snapshots=[plan('01',[a,b,c]),plan('02',[b,c,d])];
  f.frames=[q('01',Object.fromEntries([a,b,c].map(s=>[s,quote()]))),
    q('02',{[a]:quote(10000,10000,200),[b]:quote(),[c]:quote(),[d]:quote()})];
  const r=replayKrxBasket(f);
  assert.equal(Object.keys(r.strategy.positions).length,3);
  assert.equal(r.strategy.positions[d],undefined);
  assert.ok(r.strategy.positions[a]>0);
});

test('seeded market stress conserves cash/whole shares and preserves the holding count cap',()=>{
  let seed=91203;
  const draw=max=>{seed=(1664525*seed+1013904223)>>>0;return seed%max;};
  const symbols=Array.from({length:15},(_,i)=>String(100000+i));
  const snapshot=(date,list)=>({...plan(date,[]),holdings:list.map((symbol,i)=>({
    symbol,sector:'sector'+(symbols.indexOf(symbol)%5),paperBps:800
  }))});
  for(let i=0;i<150;i++){
    const before=symbols.slice(0,10),after=symbols.slice(5);
    const quotes=()=>Object.fromEntries(symbols.map(s=>[s,quote(1000+draw(30000),1000+draw(30000),1+draw(100000))]));
    const f={source:'seeded synthetic stress',initialKrw:50000000,feeBps:2+draw(40),slippageBps:5+draw(80),
      participationBps:10+draw(901),sellTaxBps:Object.fromEntries(symbols.map(s=>[s,1+draw(70)])),
      snapshots:[snapshot('01',before),snapshot('02',after)],
      frames:[q('01',quotes()),q('02',quotes())]};
    const played=replayKrxBasket(f);
    for (const book of [played.strategy,played.baseline]){
      assert.ok(book.cashKrw>=0);
      assert.ok(Object.values(book.positions).every(n=>Number.isInteger(n)&&n>0));
      assert.ok(Object.keys(book.positions).length<=10);
      for(let sector=0;sector<5;sector++){
        assert.ok(Object.keys(book.positions).filter(s=>symbols.indexOf(s)%5===sector).length<=3);
      }
      assert.ok(book.costKrw>=0);
      assert.ok(Number.isFinite(book.returnPct));
    }
  }
});

test('shared close risk does not compare different cuts or hide omitted frames',()=>{
  const f=fixture();
  f.frames=[
    q('01',{[a]:quote()}),
    q('02',{[a]:quote(10000,4000),[b]:quote(10000,null)}),
    q('02',{[a]:quote(),[b]:quote()},'09:30','10:00'),
    q('02',{[a]:quote(10000,15000),[b]:quote(10000,null)},'10:00','10:30'),
  ];
  const out=replayKrxBasket(f);
  const {alignedRisk,latestAligned}=out;
  assert.equal(alignedRisk.coverage,'incomplete');
  assert.equal(alignedRisk.commonFrames,2);
  assert.equal(alignedRisk.missedCommonFrames,2);
  assert.equal(alignedRisk.latestEligibleAt,'2026-12-02T01:30:00.000Z');
  assert.equal(latestAligned.at,'2026-12-02T01:00:00.000Z');
  assert.ok(out.baseline.maxDrawdownPct>4);
  assert.ok(alignedRisk.baselineDrawdownPct<0.1);
  assert.ok(alignedRisk.strategyDrawdownPct>alignedRisk.baselineDrawdownPct);
  assert.equal(latestAligned.differenceKrw,-4780);
  assert.equal(latestAligned.strategyCostKrw-latestAligned.baselineCostKrw,4780);
  const prefix=replayKrxBasket({...f,frames:f.frames.slice(0,1)});
  const samePrefix=replayKrxBasket({...f,frames:f.frames.slice(0,1),snapshots:f.snapshots.slice(0,1)});
  assert.deepEqual(prefix.latestAligned,samePrefix.latestAligned);
  assert.deepEqual(prefix.strategy.fillRecords,samePrefix.strategy.fillRecords);
  assert.equal(prefix.alignedRisk.strategyDrawdownPct,null);
  assert.equal(prefix.alignedRisk.coverage,'insufficient');
});

test('flat-price rotation reduces net value and worsens shared drawdown after costs',()=>{
  const f=fixture();
  f.frames[1]=q('02',{[a]:quote(),[b]:quote()});
  const result=replayKrxBasket(f);
  assert.equal(result.alignedRisk.coverage,'complete-input');
  assert.equal(result.alignedRisk.missedCommonFrames,0);
  assert.equal(result.latestAligned.differenceKrw,-4780);
  assert.ok(result.alignedRisk.strategyDrawdownPct>result.alignedRisk.baselineDrawdownPct);
});

test('terminal emits aligned risk and net-of-cost figures under base and adverse fills',async t=>{
  const f=fixture();
  f.frames[1]=q('02',{[a]:quote(),[b]:quote()});
  const folder=await mkdtemp(join(tmpdir(),'krx-replay-flat-'));
  t.after(()=>rm(folder,{force:true,recursive:true}));
  const file=join(folder,'synthetic.json');
  await writeFile(file,JSON.stringify(f));
  const cli=fileURLToPath(new URL('../scripts/krx-replay.mjs',import.meta.url));
  const {base,stress}=JSON.parse(execFileSync(process.execPath,[cli,file],{encoding:'utf8'}));
  assert.equal(base.latestAligned.differenceKrw,-4780);
  assert.equal(base.alignedRisk.commonFrames,2);
  assert.equal(stress.result.alignedRisk.coverage,'complete-input');
  assert.ok(stress.result.latestAligned.differenceKrw<base.latestAligned.differenceKrw);
  assert.ok(stress.result.alignedRisk.strategyDrawdownPct>base.alignedRisk.strategyDrawdownPct);
});

test('sector whitespace aliases cannot create a fourth holding or defeat the cap during rotation',()=>{
  const f=fixture(), c='005380', d='000270', symbols=[a,b,c,d];
  f.sellTaxBps[c]=20;f.sellTaxBps[d]=20;
  const aliased=(snapshot)=>({
    ...snapshot,holdings:snapshot.holdings.map(item=>({...item,sector:item.symbol===d?'전기　 전자':'전기 전자'})),
  });
  f.snapshots=[aliased(plan('01',symbols))];
  f.frames=[q('01',Object.fromEntries(symbols.map(symbol=>[symbol,quote()])))];
  assert.throws(()=>replayKrxBasket(f),/같은 업종이 3개/);
  f.snapshots=[aliased(plan('01',[a,b,c])),aliased(plan('02',[b,c,d]))];
  f.snapshots[1].holdings[0].sector='  전기   전자  ';
  f.frames=[q('01',Object.fromEntries([a,b,c].map(symbol=>[symbol,quote()]))),
    q('02',{[a]:quote(10000,10000,200),[b]:quote(),[c]:quote(),[d]:quote()})];
  const result=replayKrxBasket(f);
  assert.equal(Object.keys(result.strategy.positions).length,3);
  assert.equal(result.strategy.positions[d],undefined);
  assert.ok(result.strategy.positions[a]>0);
});

test('paper replay rejects calendar rollover evidence instead of filling on a different day',()=>{
  const f=fixture();
  const positions=[...f.snapshots];
  f.snapshots=[{...positions[0],observedAt:'2026-02-30T08:45:00+09:00',universeAsOf:'2026-03-03T08:30:00+09:00'}];
  f.frames=[{...f.frames[0],at:'2026-03-03T09:00:00+09:00',closeAt:'2026-03-03T09:30:00+09:00'}];
  assert.throws(()=>replayKrxBasket(f),/당시 저장한 종목 목록과 관찰 시각/);
  f.snapshots[0].observedAt='2026-03-03T08:45:00+09:00';
  f.frames[0].at='2026-02-30T09:00:00+09:00';
  assert.throws(()=>replayKrxBasket(f),/체결 기록의 시각/);
  f.frames[0].at='2026-03-03T00:00Z';
  assert.equal(replayKrxBasket(f).baseline.fills,1);
});

test('paper session clocks require strings and explicit, real ISO dates accept both local and UTC equivalents',async()=>{
  const {krxReplaySession,krxPaperTime}=await import('../public/krx-paper-execution.js');
  for(const value of ['2026-02-30T09:00:00+09:00','2026-03-01T24:00:00+09:00','2026-12-04T09:00:00Z\n','2026-12-04T09:00:00.1234Z','2026-12-04T09:00:00']){
    assert.ok(Number.isNaN(krxPaperTime(value)),value);
  }
  const valid=krxPaperTime('2028-02-29T09:00:00.25+09:00');
  assert.equal(valid,krxPaperTime('2028-02-29T00:00:00.250Z'));
  assert.ok(Number.isFinite(valid));
  assert.equal(krxReplaySession(valid,{'2028-02-29':{open:['09:00'],close:['15:30']}}),null);
  assert.ok(krxReplaySession(valid,{'2028-02-29':{open:'09:00',close:'15:30'}}));
});

test('paper replay leaves failed or unmarked activation out of strategy performance',()=>{
  const f=fixture();
  f.feeBps=0;f.slippageBps=0;
  f.snapshots=[plan('01',[a])];
  f.frames=[q('01',{[a]:quote(10000,10000,0)})];
  let r=replayKrxBasket(f);
  assert.deepEqual(r.activation,{status:'unverified',at:null});
  assert.equal(r.strategy.markedEquityKrw,f.initialKrw,'the cash mark is retained');
  for(const book of [r.strategy,r.baseline]){
    assert.equal(book.returnPct,null);
    assert.equal(book.maxDrawdownPct,null);
  }
  f.frames[0].quotes[a]=quote(10000,null);
  r=replayKrxBasket(f);
  assert.equal(r.activation.status,'stock-filled');
  assert.equal(r.strategy.fills,1);
  assert.equal(r.strategy.returnPct,null,'trade without a verified close');
  f.frames=[
    q('01',{[a]:quote(10000,10000,0)}),
    q('01',{[a]:quote(10000,null)},'09:30','10:00'),
  ];
  r=replayKrxBasket(f);
  assert.equal(r.strategy.lastMarkedAt,r.activation.at,'only the pre-activation cash mark is present');
  assert.equal(r.strategy.returnPct,null);
  f.frames=[q('01',{[a]:quote()})];
  r=replayKrxBasket(f);
  assert.equal(r.strategy.returnPct,0,'invested and marked flat is a valid zero');
  assert.equal(r.strategy.maxDrawdownPct,0);
  f.snapshots[0].holdings=[];
  f.frames[0].quotes={};
  r=replayKrxBasket(f);
  assert.deepEqual(r.activation,{status:'confirmed-cash',at:'2026-12-01T00:00:00.000Z'});
  assert.equal(r.strategy.fills,0);
  assert.equal(r.strategy.returnPct,0,'explicitly confirmed cash with a mark is a valid zero');
});

test('absent close cannot become a mark for an admitted pre-epoch synthetic date',()=>{
  const f=fixture();
  f.snapshots=[plan('01',[a])];
  f.frames=[q('01',{[a]:quote(10000,null)})];
  for(const k of ['observedAt','universeAsOf'])f.snapshots[0][k]=f.snapshots[0][k].replace('2026','1965');
  for(const k of ['at','closeAt'])f.frames[0][k]=f.frames[0][k].replace('2026','1965');
  const r=replayKrxBasket(f);
  assert.equal(r.activation.status,'stock-filled');
  assert.equal(r.strategy.lastMarkedAt,null);
  assert.equal(r.strategy.returnPct,null);
});

test('implicit session calendar rejects known closures and delayed-open premarket fills in both replay and browser',async()=>{
  const {desktopState}=await import('../public/desktop.js');
  const {krxReplaySession,krxPaperTime,krxCalendarBasis}=await import('../public/krx-paper-execution.js');
  for(const [day,clock,valid] of [['2026-12-25','09:00',false],['2027-01-04','09:00',false],['2027-01-04','10:00',true]]){
    const at=day+'T'+clock+':00+09:00',close=day+'T'+clock.slice(0,2)+':30:00+09:00',quotes={[a]:quote(10000,12000)};
    const f={source:'synthetic',initialKrw:10000000,feeBps:0,slippageBps:0,participationBps:100,sellTaxBps:{[a]:0},
      snapshots:[{observedAt:day+'T08:45:00+09:00',universeAsOf:day+'T08:30:00+09:00',holdings:[{symbol:a,sector:'가상',paperBps:800}]}],frames:[{at,closeAt:close,quotes}]};
    const r=replayKrxBasket(f);
    const doc={version:1,market:'KRX',state:'complete',checkedAt:close,rows:[{symbol:a,route:'skip',currentBps:800,quoteAt:close}],
      comparison:{symbols:[a],initialWeights:{[a]:800},initialKrw:10000000,feeBps:0,slippageBps:0,sellTaxBps:{[a]:0},participationBps:100,frames:[{at,quotes}]}};
    const cmp=desktopState(doc).comparison;
    assert.equal(r.baseline.fills,valid?1:0,day);
    assert.equal(cmp.strategies.ai.fills.length,valid?1:0,day);
    assert.equal(cmp.calendarBasis,'known-table');assert.equal(r.calendarBasis,'known-table');
    if(valid)assert.ok(r.baseline.returnPct>0);else assert.equal(r.baseline.returnPct,null);
  }
  const holiday=krxPaperTime('2026-12-25T09:00:00+09:00');
  assert.ok(krxReplaySession(holiday,{'2026-12-25':{open:'09:00',close:'15:30'}}),'explicit synthetic calendar remains authoritative');
  assert.equal(krxCalendarBasis([holiday],{}),'explicit-input');
  assert.equal(krxCalendarBasis([krxPaperTime('2028-02-29T09:00:00+09:00')]),'weekday-approximation');
});

test('unowned action rejects only the rebalance and keeps later valid decisions and existing marks',()=>{
  const f=fixture();
  f.snapshots=[plan('01',[a]),plan('02',[b]),plan('03',[a])];
  f.frames=[q('01',{[a]:quote()}),q('02',{[a]:quote(10000,9000),[b]:{...quote(),corporateAction:true}}),q('03',{[a]:quote(9000,11000)})];
  const r=replayKrxBasket(f);
  assert.equal(r.strategy.paused,null);
  assert.equal(r.strategy.blockedActionRounds,1);
  assert.ok(r.strategy.positions[a]>0);assert.equal(r.strategy.positions[b],undefined);
  assert.equal(r.strategy.lastMarkedAt,'2026-12-03T00:30:00.000Z');
  assert.equal(r.alignedRisk.commonFrames,3);assert.equal(r.alignedRisk.missedCommonFrames,0);
  assert.equal(r.unprocessedSnapshots,0);
  // No held shares at all: first invalid candidate doesn't contaminate the
  // subsequent verified initial allocation.
  const fresh=replayKrxBasket({...f,snapshots:f.snapshots.slice(1),frames:f.frames.slice(1)});
  assert.equal(fresh.strategy.paused,null);assert.equal(fresh.strategy.blockedActionRounds,1);
  assert.equal(fresh.activation.status,'stock-filled');assert.equal(fresh.activation.at,'2026-12-03T00:00:00.000Z');
  // The same flag on held A still fails closed, even if the target is B.
  f.frames[1].quotes[a].corporateAction=true;
  const held=replayKrxBasket(f);assert.ok(held.strategy.paused);assert.ok(held.baseline.paused);
  assert.equal(held.alignedRisk.commonFrames,1);
});
