import test from 'node:test';
import assert from 'node:assert/strict';
import {krxTickerWindowCoverage} from '../public/krx-ticker-window-coverage.js';

const counts=({symbol,eligibleWindows,measured,missing,targetShortfall})=>({symbol,eligibleWindows,measured,missing,targetShortfall});
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,actual+' vs '+expected);
const asDate=i=>new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10);
const fixture=(count,{cutoff=63}={})=>({
  cutoff,
  sessions:Array.from({length:count},(_,i)=>({
    date:asDate(i),
    universe:{'000660':{state:'eligible'},'005930':{state:'eligible'}},
    quotes:Object.fromEntries(['000660','005930'].map(symbol=>[symbol,{open:100,close:101,signalClose:101,openVolume:1,halted:false,corporateAction:false}])),
  })),
});

test('every ticker uses one identical grid of the latest 100 holdout windows without backfilling',()=>{
  const input=fixture(170);
  input.sessions[70].quotes['005930'].close=undefined;
  input.sessions[166].quotes['005930'].openVolume=0;
  input.sessions[167].quotes['005930'].close=undefined;
  const original=structuredClone(input);
  const report=krxTickerWindowCoverage(input);
  assert.deepEqual(input,original);
  assert.equal(report.target,100);
  assert.equal(report.windowSessions,1);
  assert.equal(report.scheduled,100);
  assert.equal(report.shortfall,0);
  assert.equal(report.firstDate,asDate(70));
  assert.equal(report.lastDate,asDate(169));
  assert.deepEqual(report.dates,Array.from({length:100},(_,i)=>asDate(70+i)));
  assert.equal(new Set(report.dates).size,100);
  assert.equal(report.reachedTarget,1);
  assert.deepEqual(report.rows.map(counts),[
    {symbol:'000660',eligibleWindows:100,measured:100,missing:0,targetShortfall:0},
    {symbol:'005930',eligibleWindows:100,measured:97,missing:3,targetShortfall:3},
  ]);
});

test('short files exclude warmup outcomes and report unscheduled windows separately from missing data',()=>{
  const input=fixture(70);
  input.sessions[0].universe['123456']={state:'eligible'};
  // The first validation window uses the preceding signal close, not its open.
  input.sessions[62].quotes['005930'].open=undefined;
  input.sessions[62].quotes['005930'].close=undefined;
  // Prior-close evidence is needed at the next entry, separately from prices
  // observed during this session.
  input.sessions[63].quotes['005930'].signalClose=undefined;
  delete input.sessions[66].universe['005930'];
  const report=krxTickerWindowCoverage(input);
  assert.equal(report.firstDate,asDate(63));
  assert.equal(report.scheduled,7);
  assert.equal(report.shortfall,93);
  assert.equal(report.reachedTarget,0);
  assert.deepEqual(report.rows.map(counts),[
    {symbol:'000660',eligibleWindows:7,measured:7,missing:0,targetShortfall:93},
    {symbol:'005930',eligibleWindows:6,measured:4,missing:3,targetShortfall:96},
    {symbol:'123456',eligibleWindows:0,measured:0,missing:7,targetShortfall:100},
  ]);
});

test('ineligible exits, halts and corporate actions never create an observed window',()=>{
  const input=fixture(73);
  const symbol='005930';
  input.sessions[63].quotes[symbol].halted=true;
  input.sessions[65].quotes[symbol].corporateAction=true;
  input.sessions[67].universe[symbol].state='excluded';
  delete input.sessions[69].quotes[symbol];
  input.sessions[71].quotes[symbol].open=null;
  const {rows}=krxTickerWindowCoverage(input);
  assert.deepEqual(counts(rows[1]),{symbol,eligibleWindows:9,measured:1,missing:9,targetShortfall:99});
});

test('duplicate, reordered or impossible dates fail closed without counting windows',()=>{
  const repeated=fixture(68);
  repeated.sessions[67].date=repeated.sessions[66].date;
  assert.throws(()=>krxTickerWindowCoverage(repeated),/ticker-window-calendar/);
  const reversed=fixture(68);
  [reversed.sessions[67],reversed.sessions[66]]=[reversed.sessions[66],reversed.sessions[67]];
  assert.throws(()=>krxTickerWindowCoverage(reversed),/ticker-window-calendar/);
  const invalid=fixture(68);
  invalid.sessions[30].date='2024-02-30';
  assert.throws(()=>krxTickerWindowCoverage(invalid),/ticker-window-calendar/);
  assert.throws(()=>krxTickerWindowCoverage(fixture(68,{cutoff:0})),/ticker-window-cutoff/);
});

test('an empty holdout never inflates warmup records into validation coverage',()=>{
  const input=fixture(63);
  const report=krxTickerWindowCoverage(input);
  assert.equal(report.scheduled,0);
  assert.equal(report.firstDate,null);
  assert.equal(report.lastDate,null);
  assert.deepEqual(report.dates,[]);
  assert.ok(report.rows.every(({measured,missing,targetShortfall})=>measured===0&&missing===0&&targetShortfall===100));
});


test('known base and double costs use the same observed dates; unknown sell tax stays unknown',()=>{
  const input=fixture(66);
  input.feeBps=10;input.slippageBps=20;
  const symbol='005930';
  input.sessions[63].universe[symbol].sellTaxBps=30;
  input.sessions[64].quotes[symbol].close=104; // No tax record: only gross can be measured.
  input.sessions[65].quotes[symbol].close=99;
  input.sessions[65].universe[symbol].sellTaxBps=40;
  const result=krxTickerWindowCoverage(input);
  assert.equal(result.costBasis,'proportional-round-trip-assumption');
  assert.equal(result.costStressMultiplier,2);
  const [unknown,row]=result.rows;
  assert.equal(row.measured,3);
  near(row.meanGrossBps,400/3);
  assert.equal(row.costKnown,2);
  near(row.meanCostMatchedGrossBps,0);
  const expect=(close,tax,m)=>(close/100*(1-.002*m)/(1+.002*m)*(1-(.001+tax/10000)*m)/(1+.001*m)-1)*10000;
  near(row.meanNetBps,(expect(101,30,1)+expect(99,40,1))/2);
  near(row.medianNetBps,row.meanNetBps);
  near(row.meanNet2xBps,(expect(101,30,2)+expect(99,40,2))/2);
  assert.ok(row.meanNet2xBps<row.meanNetBps);
  assert.equal(row.netPositiveCount,1);
  assert.equal(row.netPositiveRate,.5);
  assert.equal(unknown.costKnown,0);
  near(unknown.meanGrossBps,100);
  for(const key of ['meanCostMatchedGrossBps','meanNetBps','meanNet2xBps','medianNetBps','netPositiveCount','netPositiveRate'])
    assert.equal(unknown[key],null,key);
});

test('explicit zero costs are known, while missing costs or unobserved prices do not become zero returns',()=>{
  const input=fixture(64);
  input.feeBps=0;input.slippageBps=0;
  input.sessions[63].universe['000660'].sellTaxBps=0;
  input.sessions[63].quotes['000660'].close=100;
  input.sessions[63].quotes['005930'].close=null;
  const [flat,unobserved]=krxTickerWindowCoverage(input).rows;
  assert.equal(flat.costKnown,1);
  assert.equal(flat.meanGrossBps,0);
  assert.equal(flat.meanNetBps,0);
  assert.equal(flat.meanNet2xBps,0);
  assert.equal(flat.netPositiveRate,0);
  assert.equal(unobserved.measured,0);
  assert.equal(unobserved.meanGrossBps,null);
  delete input.feeBps;
  const missing=krxTickerWindowCoverage(input).rows[0];
  assert.equal(missing.meanGrossBps,0);
  assert.equal(missing.costKnown,0);
  assert.equal(missing.meanNetBps,null);
});
