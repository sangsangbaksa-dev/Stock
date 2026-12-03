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
const draft={version:1,market:'KRX',state:'complete',checkedAt:at,coverage:krxCoverage(listings,rows,series),rows};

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
