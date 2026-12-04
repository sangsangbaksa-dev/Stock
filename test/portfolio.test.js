import test from 'node:test';
import assert from 'node:assert/strict';
import {newAccount,settleAndMark} from '../lib/performance.js';
import {clearance,parseOrders,routeSymbols} from '../lib/routing.js';

const order = (symbol,action='buy',bps=1000)=>({symbol,action,bps,note:'모의 검증'});
const time = minute=>`2026-11-30T14:${minute}:00.000Z`;
const data = ['00','30','55'].map(minute=>({t:time(minute),o:100,c:105}));

test('queue does not exceed five ordinary debates even if model over-selects',()=>{
  const markets=Array.from({length:10},(_,i)=>({symbol:'S'+i,tradable:true,move:i===0?.05:0}));
  const proposed=markets.map(({symbol},i)=>({symbol,route:i===0?'urgent':'debate',priority:i,note:'근거'}));
  const result=routeSymbols(proposed,markets,[],new Date(time('55')));
  assert.equal(result.filter(row=>row.route==='debate').length,5);
  assert.equal(result.find(row=>row.symbol==='S0').route,'urgent');
  assert.equal(result.find(row=>row.symbol==='S1').route,'skip');
  assert.throws(()=>routeSymbols(proposed.slice(1),markets,[],new Date(time('55'))));
});

test('paper fills wait for a common bar after approval and leave unrelated positions alone',()=>{
  const original = {...newAccount(),pending:{at:time('00'),orders:[order('AAPL'),order('JNJ')]}};
  const partial = [{symbol:'AAPL',bars:data.slice(0,2)},{symbol:'JNJ',bars:data.slice(0,1)}];
  assert.deepEqual(settleAndMark(original,partial,new Date(time('30'))).positions,{});
  const available = partial.map(item=>({...item,bars:data}));
  const bought = settleAndMark(original,available,new Date('2026-11-30T15:00:00Z'));
  assert.equal(bought.fills.length,2);
  assert.equal(bought.fills[0].at,time('30'));
  assert.ok(bought.cash<8000 && bought.cash>7990);
  assert.equal(bought.pending,null);
  assert.equal(original.cash,10000);
  assert.deepEqual(settleAndMark(bought,available,new Date('2026-11-30T15:30:00Z')).fills,bought.fills);
  const sell = {...bought,pending:{at:time('30'),orders:[order('AAPL','sell',0)]}};
  const after=settleAndMark(sell,available,new Date('2026-11-30T15:00:00Z'));
  assert.deepEqual(Object.keys(after.positions),['JNJ']);
  assert.equal(after.positions.JNJ.units,bought.positions.JNJ.units);
});

test('refresh enforces cash floor and group caps at fill prices',()=>{
  const symbols=['AAA','BBB','CCC','DDD','AAPL','MSFT','NVDA','PG','JNJ','CAT'];
  const ready={...newAccount(),pending:{at:time('00'),orders:symbols.map(symbol=>order(symbol))}};
  const account=settleAndMark(ready,symbols.map(symbol=>({symbol,bars:data.map(bar=>({...bar,c:100}))})),new Date('2026-11-30T15:00:00Z'));
  const unknown=symbols.slice(0,4).reduce((total,symbol)=>total+(account.positions[symbol]?.units||0)*100,0);
  assert.ok(unknown/account.equity<=.3);
  assert.ok(account.cash/account.equity>=.2-1e-12);
  assert.throws(()=>parseOrders([order('AAPL','buy',1100)],{AAPL:'buy'},[],1000));
  assert.equal(parseOrders([order('AAPL','sell',0)],{AAPL:'buy'},[{symbol:'AAPL',bps:500}],1000)[0].action,'hold');
});

test('paper changes require a sourced risk direction and two distinct supporting debate votes',()=>{
  const symbol='AAPL';
  const opinion=(action,origins=['iex:AAPL'])=>({symbol,action,origins});
  const role=(name,item)=>({role:name,available:true,items:[item]});
  const stage=(...rows)=>({status:'ok',rows});
  const buy=opinion('buy');
  const votes=stage(role('증거',buy),role('위험',buy),role('반론',opinion('hold')));
  const allowed=(route,risk,jury=votes)=>clearance([{symbol,route}],stage(),jury,stage(role('위험 재검토',risk)))[symbol];
  assert.equal(allowed('debate',buy),'buy');
  assert.equal(allowed('debate',opinion('sell')),'hold');
  assert.equal(allowed('debate',buy,stage(role('증거',buy),role('증거',buy))),'hold');
  assert.equal(allowed('debate',buy,stage(role('증거',buy),role('위험',opinion('buy',[])))),'hold');
  assert.equal(allowed('urgent',opinion('buy',[])),'hold');
  assert.equal(allowed('urgent',opinion('sell')),'sell');
});
