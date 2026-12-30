import test from 'node:test';
import assert from 'node:assert/strict';
import {krxCoverage} from '../lib/krx-coverage.js';
import {matchingKrxCoverage,normaliseKrxCoverage} from '../public/krx-coverage.js';
import {desktopState} from '../public/desktop.js';

const at='2026-12-03T09:32:00+09:00', quoteAt='2026-12-03T09:30:00+09:00';
const rows=['KOSPI','KOSDAQ','KONEX'].map((listingMarket,i)=>({symbol:String(i+100000),listingMarket,
  sector:i<2?'확인 업종':null,quoteAt:i===2?null:quoteAt,currentBps:0,route:'skip'}));
const listings=[...rows.map(row=>({symbol:row.symbol,market:row.listingMarket})),{symbol:'100004',market:'KOSDAQ'}];
const series=rows.map((row,i)=>({symbol:row.symbol,daily:{sessions:25},...(i===1?{issue:'뉴스 조회 실패'}:{})}));
const draft={version:1,market:'KRX',state:'complete',checkedAt:at,coverage:krxCoverage(listings,rows,series,at),rows};

test('coverage distinguishes listed, queried, fresh, ready and industry matches by market',()=>{
  assert.deepEqual(draft.coverage.markets.KOSDAQ,{listed:2,requested:1,fresh:1,ready:0,industryKnown:1});
  assert.deepEqual(draft.coverage.markets.KONEX,{listed:1,requested:1,fresh:0,ready:0,industryKnown:0});
  assert.deepEqual(desktopState(draft).snapshot.publication.coverage,draft.coverage);
});
test('market coverage cannot be fabricated, stripped, mismatched, or inconsistent with rows',()=>{
  const result=structuredClone(draft);
  result.coverage.markets.KONEX.ready=1;
  assert.equal(normaliseKrxCoverage(result.coverage,rows,at),null);
  assert.equal(matchingKrxCoverage(draft,result),false);
  delete result.coverage.markets;
  assert.equal(matchingKrxCoverage(draft,result),false);
  assert.equal(matchingKrxCoverage(draft,structuredClone(draft)),true);
});

test('coverage counts only prices less than one complete half-hour old at the recording timestamp',()=>{
  const checkedAt='2026-12-04T01:00:00.000Z';
  const quotes=['2026-12-03T06:30:00.000Z','2026-12-04T00:30:00.000Z',
    '2026-12-04T00:30:01.000Z','2026-12-04T01:00:00.000Z','2026-12-04T01:00:01.000Z'];
  const rows=quotes.map((quoteAt,i)=>({symbol:String(900001+i),route:'skip',currentBps:0,listingMarket:'KOSPI',quoteAt,sector:'가상 업종'}));
  const listings=rows.map(r=>({symbol:r.symbol,market:'KOSPI'})),series=rows.map(r=>({symbol:r.symbol,daily:{sessions:20}}));
  const receipt=krxCoverage(listings,rows,series,checkedAt);
  assert.equal(receipt.fresh,2);assert.equal(receipt.markets.KOSPI.ready,2);
  assert.deepEqual(normaliseKrxCoverage(receipt,rows,checkedAt),receipt);
  // Browser also rejects a forged legacy claimed-fresh count for prior-day prices.
  const goodRows=rows.slice(0,4);
  const goodReceipt=krxCoverage(listings.slice(0,4),goodRows,series.slice(0,4),checkedAt);
  const file={version:1,market:'KRX',state:'complete',checkedAt,rows:goodRows,coverage:goodReceipt};
  assert.equal(desktopState(file).snapshot.publication.coverage.fresh,2);
  const forged=structuredClone(file);forged.coverage.fresh=4;forged.coverage.markets.KOSPI.fresh=4;forged.coverage.markets.KOSPI.ready=4;
  assert.equal(normaliseKrxCoverage(forged.coverage,goodRows,checkedAt),null);
  assert.equal(desktopState(forged).snapshot.publication.coverage,null);
  const bad=[{...rows[0],quoteAt:'2026-11-31T00:30:01.000Z'}];
  assert.equal(krxCoverage(listings.slice(0,1),bad,series.slice(0,1),'2026-12-01T01:00:00Z').fresh,0);
});
