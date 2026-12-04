import test from 'node:test';
import assert from 'node:assert/strict';
import {runComparison} from '../public/comparison.js';
import {desktopState} from '../public/desktop.js';
import {routeSymbols} from '../lib/routing.js';

const symbols=['AAPL','MSFT','NVDA','GOOGL','JPM','UNH','XOM','PG','CAT','AMZN'];
const at = clock=>'2026-11-30T'+clock+':00Z';
const table = (value,first=value)=>Object.fromEntries(symbols.map((symbol,i)=>[symbol,i===0?first:value]));

test('common opening, equal-weight hold, and delayed paired decisions produce comparable net results',()=>{
  const frames=[
    {at:at('14:00'),open:table(100),close:table(100),decidedAt:at('14:30'),ai:table(750,1000),noDebate:null,isolated:true},
    {at:at('14:30'),open:table(100),close:table(100,200)},
    {at:at('15:00'),open:table(100,200),close:table(100,240)}
  ];
  const before=runComparison({symbols,frames:frames.slice(0,2)},symbols);
  assert.equal(before.pairedRounds,0);
  assert.equal(before.strategies.ai.equity,before.strategies.equal.equity);
  const after=runComparison({symbols,frames},symbols);
  assert.equal(after.pairedRounds,1);
  assert.equal(after.strategies.equal.equity,after.strategies.noDebate.equity);
  assert.notEqual(after.strategies.ai.equity,after.strategies.equal.equity);
  assert.ok(after.strategies.ai.cost>=after.strategies.equal.cost);
  assert.throws(()=>runComparison({symbols,frames:[{...frames[0],isolated:false}]},symbols),/독립 실행/);
});

test('urgent news waits for a later quote in both Desktop and server routing',()=>{
  const rows=symbols.map(symbol=>({symbol,route:symbol==='AAPL'?'urgent':'skip',currentBps:900,targetBps:800,
    quoteAt:at('14:30'),newsAt:at('14:45'),reason:'실적 확인'}));
  const state=desktopState({version:1,state:'complete',checkedAt:at('15:00'),rows});
  assert.equal(state.snapshot.publication.routing[0].waiting,true);
  assert.equal(state.snapshot.publication.routing[0].targetBps,900);
  const quotes=symbols.map(symbol=>({symbol,tradable:true,quoteAt:at('14:30'),move:0}));
  const routes=rows.map(row=>({symbol:row.symbol,route:row.route,priority:90,note:'근거',newsId:1}));
  const news=[{id:1,symbols:['AAPL'],source:'Example',at:at('14:45')}];
  const result=routeSymbols(routes,quotes,news,new Date(at('15:00')));
  assert.equal(result[0].waiting,true);
  assert.equal(result[0].newsAt,at('14:45'));
});

test('votes on the same release count as one origin',async()=>{
  const {jurySummary}=await import('../public/comparison.js');
  const snapshot=jurySummary([
    {voter:'A',action:'buy',origins:['sec:123']},
    {voter:'B',action:'buy',origins:['SEC:123','sec:123']},
    {voter:'C',action:'buy',origins:['sec:123']}
  ]);
  assert.deepEqual(snapshot.results[0],{action:'buy',votes:3,independentSources:1});
});

test('volume compares only the same New York bar across days and daylight changes',async()=>{
  const {compareVolume}=await import('../lib/volume.js');
  const bars=[
    {t:'2026-10-28T13:30:00Z',v:80},{t:'2026-10-29T13:30:00Z',v:100},
    {t:'2026-10-30T13:30:00Z',v:120},{t:'2026-11-02T14:00:00Z',v:9999},
    {t:'2026-11-02T14:30:00Z',v:150}
  ];
  assert.deepEqual(compareVolume(bars),{scope:'Alpaca IEX',slot:'09:30',samples:3,percent:50});
});

test('AI-only decision tracks net performance without inventing an independent opinion',()=>{
  const frames=[
    {at:at('14:00'),open:table(100),close:table(100),decidedAt:at('14:31'),ai:table(750,1000)},
    {at:at('15:00'),open:table(100),close:table(100,125)}
  ];
  const result=runComparison({symbols,frames},symbols);
  assert.equal(result.appliedRounds,1);
  assert.equal(result.pairedRounds,0);
  assert.deepEqual(Object.keys(result.strategies.ai.positions),symbols);
  const stockValue=Object.values(result.strategies.ai.positions).reduce((sum,p)=>sum+p.units*p.mark,0);
  assert.ok(Math.abs(result.strategies.ai.cash+stockValue-result.strategies.ai.equity)<1e-8);
  assert.equal(result.strategies.noDebate,undefined);
  assert.ok(result.strategies.ai.equity>result.strategies.equal.equity);
});

test('comparison reports pending and superseded decisions without claiming both filled',()=>{
  const frames=[
    {at:at('13:00'),open:table(100),close:table(100),decidedAt:at('14:01'),ai:table(750,1000)},
    {at:at('13:30'),open:table(100),close:table(100),decidedAt:at('14:15'),ai:null},
    {at:at('15:00'),open:table(100),close:table(100),decidedAt:at('15:30'),ai:table(750,1000)}
  ];
  const result=runComparison({symbols,frames},symbols);
  assert.equal(result.appliedRounds,1);
  assert.equal(result.supersededRounds,1);
  assert.equal(result.pendingRounds,1);
  assert.equal(result.strategies.ai.equity,result.strategies.equal.equity);
});

test('only the newest pending decision can fill when the next common bar arrives',()=>{
  const frames=[
    {at:at('13:00'),open:table(100),close:table(100),ai:null,decidedAt:at('14:05')},
    {at:at('13:30'),open:table(100),close:table(100),ai:null,decidedAt:at('14:10')}
  ];
  const waiting=runComparison({symbols,frames},symbols);
  assert.deepEqual([waiting.appliedRounds,waiting.supersededRounds,waiting.pendingRounds],[0,1,1]);
  const filled=runComparison({symbols,frames:[...frames,{at:at('14:30'),open:table(100),close:table(100)}]},symbols);
  assert.deepEqual([filled.appliedRounds,filled.supersededRounds,filled.pendingRounds],[1,1,0]);
});
