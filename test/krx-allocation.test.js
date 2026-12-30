import assert from 'node:assert/strict';
import test from 'node:test';
import {validateKrxAllocation,validateKrxTargets} from '../public/krx-result.js';
import {groupKrxSectors} from '../public/krx-industry.js';
import {krxReviewPolicy,priceOrigin} from '../public/trade-case.js';

const at='2026-12-04T09:32:00+09:00';
const row=(symbol,sector,currentBps,targetBps,extra={})=>({symbol,sector,currentBps,
  ...(targetBps===undefined?{route:'skip'}:{targetBps,route:'debate'}),quoteAt:'2026-12-04T09:30:00+09:00',
  reason:'검증된 근거',invalidate:'새 자료 확인',tradeCase:{basis:'증거',horizonSessions:7,roundTripCostBps:20,grossEdgeBps:40},
  votes:['증거','위험','반론'].map(voter=>({voter,action:targetBps>currentBps?'buy':'sell',origins:[priceOrigin(symbol)]})),...extra});
const check=rows=>validateKrxTargets(rows,at,'complete',krxReviewPolicy);

test('normalized label aliases cannot bypass the 30% sector cap',()=>{
  assert.throws(()=>check([
    row('005930','  반도체　 제조업 ',1800),
    row('000660','반도체 제조업',700,1500),
  ]),/30%/);
  assert.throws(()=>check([
    row('005930','ＳＥＭＩ',1800),
    row('000660','semi ',700,1500),
  ]),/30%/);
});
test('pinned supplier code joins aliases and unlabeled-code peers cannot split a group',()=>{
  const a=row('005930','반도체 제조업',1800,undefined,{sectorSource:'KRX KIND',sectorCode:'C26'});
  const b=row('000660','반도체 부품',700,1500,{sectorSource:'KRX KIND',sectorCode:' c26 '});
  const c=row('0061P0',' 반도체 부품 ',800);
  const groups=groupKrxSectors([a,b,c]);
  assert.equal(new Set(groups).size,1);
  assert.throws(()=>check([a,b]),/30%/);
});
test('a prior 38% breach may shrink to 34% but cannot reallocate or worsen',()=>{
  assert.doesNotThrow(()=>check([row('005930','반도체',3800,3400)]));
  assert.doesNotThrow(()=>check([row('005930','반도체',3800,3000)]));
  assert.throws(()=>check([row('005930','반도체',3800,3900)]),/30%/);
  assert.throws(()=>check([
    row('005930','반도체',3800,3400),row('000660','소프트웨어',800,1000),
  ]),/30%/);
  assert.throws(()=>check([
    row('005930','반도체',3800,3400),row('000660','소프트웨어',2500),row('0061P0','자동차',2400),
  ]),/현금/);
});
test('sector-only breaches may shrink, not move weights between their constituent names',()=>{
  assert.doesNotThrow(()=>validateKrxAllocation([row('005930','반도체',2300,1900),row('000660','반도체 ',1500)]));
  assert.throws(()=>validateKrxAllocation([row('005930','반도체',2300,1800),row('000660','반도체 ',1500,1600)]),/30%/);
  assert.throws(()=>validateKrxAllocation([row('005930','반도체',2300),row('000660','반도체 ',1500),row('0061P0','자동차',900,800)]),/30%/);
});
