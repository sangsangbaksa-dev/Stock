import test from 'node:test';
import assert from 'node:assert/strict';
import {createBenchmark} from '../desk-app/lib/benchmark.js';

test('거래 첫날 시가 기준으로 계좌와 코스피를 비교하고 차이는 반올림 전에 계산한다',async()=>{
  let now=Date.parse('2026-12-29T16:00:00+09:00'), calls=0;
  const calc=createBenchmark(async()=>{
    calls++;
    return {ok:true,json:async()=>[{localTradedAt:'2026-12-29',closePrice:'5,238.44'}]};
  },()=>now);
  assert.equal(calc(10000000).market,null);
  await new Promise(resolve=>setImmediate(resolve));
  const b=calc(10086140);
  assert.deepEqual([b.account,b.market,b.gap].map(n=>(n*100).toFixed(2)),['0.86','1.11','-0.24']);
  now+=86400000;
  assert.equal(calc(11000000).account.toFixed(2),'0.10');
  assert.equal(calls,2);
});

test('지수 조회 오류가 발생해도 계좌 수익률을 유지하고 차이를 표시하지 않는다',async()=>{
  const calc=createBenchmark(async()=>{throw Error()},()=>Date.parse('2026-12-30'));
  calc(10000000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calc(10000000).account,0);
  assert.equal(calc(10000000).gap,null);
});
