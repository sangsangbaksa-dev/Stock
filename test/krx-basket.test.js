import test from 'node:test';
import assert from 'node:assert/strict';
import {paperBasket} from '../lib/krx-basket.js';

test('paper basket normalizes sector whitespace before its three-name concentration test',()=>{
  const sectors=['전기 전자','전기   전자','전기　전자',' 전기 전자 ','식품'];
  const rows=sectors.map((sector,i)=>({
    symbol:String(i+1).padStart(6,'0'),sector,quoteAt:'2024-12-04T00:30:00.000Z',
  }));
  const daily=rows.map(({symbol})=>({symbol,bars:Array.from({length:20},(_,i)=>({
    date:'202411'+String(i+1).padStart(2,'0'),c:10000,v:50000,
  }))}));
  const result=paperBasket({draft:{rows},daily});
  assert.equal(result.eligible,5);
  assert.deepEqual(result.holdings.map(({symbol,sector})=>[symbol,sector]),[
    ['000001','전기 전자'],['000002','전기 전자'],['000003','전기 전자'],['000005','식품'],
  ]);
  assert.equal(result.cashBps,6800);
});
