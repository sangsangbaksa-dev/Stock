import {basketPacket} from './fixtures/krx-basket-packet.js';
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
  const result=paperBasket(basketPacket(rows,daily));
  assert.equal(result.eligible,5);
  assert.deepEqual(result.holdings.map(({symbol,sector})=>[symbol,sector]),[
    ['000001','전기 전자'],['000002','전기 전자'],['000003','전기 전자'],['000005','식품'],
  ]);
  assert.equal(result.cashBps,6800);
});

test('missing, stale and non-equity classification leave the basket in cash',()=>{
  const rows=['122630','005930'].map(symbol=>({symbol,sector:'산업',quoteAt:'2026-12-04T00:30:00Z'}));
  const daily=rows.map(({symbol})=>({symbol,bars:Array.from({length:20},(_,i)=>({
    date:'202611'+String(i+1).padStart(2,'0'),c:10000,v:50000}))}));
  const packet=basketPacket(rows,daily);
  assert.equal(paperBasket({...packet,entryEligibility:undefined}).cashBps,10000);
  packet.entryEligibility['122630'].group='EF';
  packet.entryEligibility['005930'].day='2026-12-03';
  assert.equal(paperBasket(packet).cashBps,10000);
});
