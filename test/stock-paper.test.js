import test from 'node:test';
import assert from 'node:assert/strict';
import {advance,emptyBook,targets,summary,initialCash,rebalanceBandBps} from '../lib/stock-paper.js';
import {paperProjection} from '../lib/stock-paper-projection.js';
import {previousHistorySession,recentHistoryDates} from '../lib/krx-history-window.js';
import {seoulDay} from '../lib/krx-universe.js';
const first='2026-12-28T00:42:00.000Z',second='2026-12-28T01:12:00.000Z';
const q={'005930':{price:100000,name:'A'}},w={'005930':800};
test('paper orders need confirmation; exit also waits for next quote, with both costs',()=>{
  const a=advance(emptyBook(),w,q,first);
  assert.equal(a.fills.length,0);
  const b=advance(a,w,q,second);
  assert.equal(b.units['005930'],40);
  assert.equal(b.cash,initialCash-4004000);
  const rotate=(v,at)=>advance(v,{'000270':800},{...q,'000270':{price:100000}},at);
  const same=rotate(rotate(b,'2026-12-28T01:42:00.000Z'),'2026-12-28T02:12:00.000Z');
  assert.equal(same.units['005930'],40);
  const c=rotate(b,'2026-12-29T01:42:00.000Z');
  const d=rotate(c,'2026-12-29T02:12:00.000Z');
  assert.equal(d.units['005930'],undefined);
  assert.equal(d.fills[1].side,'sell');
  assert.equal(d.fills[2].side,'buy');
  assert.equal(d.cash+3900000,initialCash-11900);
  assert.throws(()=>advance(b,w,q,second));
  assert.throws(()=>advance(b,w,{},'2026-12-28T01:42:00.000Z'));
  assert.equal(advance(a,w,q,'2026-12-29T00:42:00.000Z').fills.length,0);
});
test('dashboard projection excludes raw prices and internal state',()=>{
  const b=advance(advance(emptyBook(),w,q,first),w,q,second);
  const data=paperProjection({...summary(b,q),account:'never',key:'never'});
  assert.equal(data.returnBps,-1);
  assert.doesNotMatch(JSON.stringify(data),/never|price|cash|fee/);
  assert.throws(()=>paperProjection({...data,kind:'real'}));
});
test('existing Stock basket ranks by market cap and limits sector concentration',()=>{
  const dates=recentHistoryDates(previousHistorySession(seoulDay(new Date(first))),20);
  const quotes={},list=Array.from({length:12},(_,i)=>{
    const symbol=String(i+1).padStart(6,'0');
    quotes[symbol]={sector:i<5?'금융':'업종'+i,bars:Array.from({length:20},(_,j)=>({
      date:dates[j],c:100000,v:100000}))};
    return {symbol,market:'KOSPI',group:'ST',entryBlock:null,marketCapEok:10000+i};
  });
  const selected=targets(list,quotes,{KOSPI:'2026-12-28'},first);
  assert.equal(Object.keys(selected).length,10);
  assert.equal(selected['000001'],undefined);
  assert.equal(selected['000005'],800);
});
test('a held target is rebalanced only after it drifts by the band; exits ignore the band',()=>{
  assert.equal(rebalanceBandBps,100);
  const two={'005930':{price:100000},'000270':{price:100000}},book={...emptyBook(),cash:initialCash-7_600_000,
    units:{'005930':36,'000270':40},at:first};
  // 36주는 목표 8%에서 0.8%p 모자란다: 그대로 둔다.
  assert.deepEqual(advance(book,{'005930':800,'000270':800},two,second).pending,{});
  const wide={...book,cash:book.cash+200_000,units:{'005930':34,'000270':40}};
  assert.deepEqual(advance(wide,{'005930':800,'000270':800},two,second).pending,{'005930':6});
  // 바스켓에서 빠진 종목은 비중이 작아도 전량 정리 대상이다.
  const small={...book,cash:initialCash-300_000,units:{'005930':3}};
  assert.deepEqual(advance(small,{'000270':800},two,second).pending,{'005930':-3,'000270':40});
});
