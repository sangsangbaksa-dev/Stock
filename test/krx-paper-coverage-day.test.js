import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {krxEntryPolicy} from '../lib/krx-universe.js';
import {krxReviewPolicy} from '../public/trade-case.js';
import {validateKrxCoverageDayReceipt as verify} from '../lib/krx-paper-coverage-day.js';
const day='2026-12-07',base=Date.parse(day+'T00:00:00Z'),at=m=>new Date(base+m*60000).toISOString();
const a='000001',b='000002';
function packet(m,symbol,{blocked=false}={}){
 const checkedAt=at(m),bar=at(Math.floor(m/30)*30),holdings=symbol?[{symbol,sector:'fixture',paperBps:800}]:[];
 const snap={observedAt:at(m+0.2),universeAsOf:at(m+0.1),holdings};
 const code=symbol??a,p={reviewPolicy:krxReviewPolicy,draft:{version:1,state:'complete',market:'KRX',checkedAt,reviewPolicy:krxReviewPolicy,
   rows:[{symbol:code,sector:'fixture',listingMarket:'KOSPI',quoteAt:bar,currentBps:symbol?800:0}]},issues:[],
   entryEligibility:{[code]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:blocked?'시장경보 지정':null}},
   universe:{dates:{KOSPI:day,KOSDAQ:day,KONEX:day}},paperBasket:{type:'equal-weight-paper-reference',targetHoldings:10,
    cashBps:10000-800*holdings.length,holdings},paperReplaySnapshot:snap,portfolioBaseline:{version:1,source:'configured',symbols:symbol?[symbol]:[]}};
 const bytes=Buffer.from(JSON.stringify(p)+'\n');
 return {snap,bytes,proof:{version:1,kind:'krx-paper-week-entry-proof',checkedAt,packetSha256:createHash('sha256').update(bytes).digest('hex')}};
}
function make(list=[packet(1,a),packet(31,b)]){
 const source={version:1,kind:'krx-paper-coverage-day',day,recordedAt:at(90),snapshots:list.map(x=>x.snap),
   entryProofs:list.map(x=>x.proof),frames:[{[a]:1000},{[a]:1001,[b]:500},{[b]:501}].map((closePrices,i)=>({at:at(i*30),closeAt:at((i+1)*30),closePrices}))};
 return {source,ctx:{day,session:{open:'09:00',close:'10:30'},deadline:at(180),asOf:new Date(at(91)),entryPacketBytes:list.map(x=>x.bytes)}};
}
test('pure half-hour close coverage for a shortened session follows actual observed ticker changes; no money, execution or official feed claim',()=>{
 const {source,ctx}=make(),r=verify(source,ctx);
 assert.deepEqual(r,{version:1,kind:'krx-paper-coverage-check',day,state:'coverage-only',coverageWindow:'full-session',omittedOpeningFrames:0,checkedSnapshots:2,checkedFrames:3,
   distinctSymbols:2,localCloseMarks:4,scope:'local-closing-marks-and-entry-classification',officialQuoteProvenance:'not-verified',
   providerPermission:'not-verified',marketWideCoverage:false,executionVerified:false,profitLossVerified:false});
 assert.doesNotMatch(JSON.stringify(r),/000001|000002|1001/);
});
test('frame opens/closes obey attached KST calendar; gaps, overlaps, shifted marks, reorder and unfinished report are not credited',()=>{
 for(const edit of [s=>s.frames.pop(),s=>s.frames.reverse(),s=>s.frames[1].at=at(29),s=>s.frames[2].closeAt=at(89),
   s=>s.frames[2].closeAt=at(91),s=>s.recordedAt=at(89),s=>s.recordedAt=at(92)]){
   const {source,ctx}=make();edit(source);assert.throws(()=>verify(source,ctx));}
 const {source,ctx}=make();assert.throws(()=>verify(source,{...ctx,deadline:at(90)}));
 assert.throws(()=>verify(source,{...ctx,session:{open:'09:01',close:'10:30'}}));
});
test('roster addition, deletion, replacing intraframe predecessor, invalid numbers and case/shape make marks invalid',()=>{
 for(const edit of [s=>delete s.frames[1].closePrices[a],s=>delete s.frames[1].closePrices[b],
  s=>s.frames[2].closePrices[a]=2,s=>s.frames[2].closePrices[b]=0,s=>s.frames[2].closePrices[b]='1',
  s=>s.frames[2].closePrices[b]=Infinity,s=>s.frames[2].closePrices[b]=1.25,s=>s.frames[2].closePrices[b]=null]){
  const {source,ctx}=make();edit(source);assert.throws(()=>verify(source,ctx));}
});
test('paper/actual source flags, cost, fills, open volume, orders and replay placeholders are not accepted even if false/zero',()=>{
 for(const key of ['source','broker','income','fees','replay','orders','fills','executionVerified']){
   const {source,ctx}=make();source[key]=false;assert.throws(()=>verify(source,ctx),/envelope/);}
 for(const key of ['open','openVolume','corporateAction','halted','costBps','trades']){
   const {source,ctx}=make();source.frames[0][key]=0;assert.throws(()=>verify(source,ctx),/frame/);}
});
test('original byte match and independent direct-equity classification required; a locally rehashed rejected original is still rejected',()=>{
 for(const list of [[packet(1,a,{blocked:true}),packet(31,b)],[packet(31,b),packet(1,a)],[packet(1,a),packet(2,b)],
   [packet(31,a),packet(61,b)]]){
   const {source,ctx}=make(list);assert.throws(()=>verify(source,ctx));}
 const {source,ctx}=make();
 ctx.entryPacketBytes[0]=Buffer.concat([ctx.entryPacketBytes[0],Buffer.from(' ')]);assert.throws(()=>verify(source,ctx),/digest/);
 assert.throws(()=>verify(source,{...ctx,entryPacketBytes:[]}));
});
test('positions absent for a full interval, even explicitly configured cash, need separate independent benchmark evidence',()=>{
 const {source,ctx}=make([packet(1,null),packet(31,b)]);source.frames[0].closePrices={};
 assert.throws(()=>verify(source,ctx),/no-independent-market-benchmark/);
});
test('declared observed session begins at exactly the frame containing the first authenticated roster and cannot skip the final frame',()=>{
 const {source,ctx}=make([packet(32,a),packet(62,b)]);
 source.frames=source.frames.slice(1);
 source.frames[0].closePrices={[a]:1000};
 source.frames[1].closePrices={[a]:1001,[b]:500};
 assert.throws(()=>verify(source,ctx),/incomplete-coverage-day/);
 source.window='observed-session';
 const r=verify(source,ctx);
 assert.equal(r.coverageWindow,'observed-session');assert.equal(r.omittedOpeningFrames,1);assert.equal(r.checkedFrames,2);
 assert.equal(r.executionVerified,false);assert.equal(r.profitLossVerified,false);
 for(const edit of [s=>s.frames.shift(),s=>s.frames.pop(),s=>s.frames[0].at=at(0),s=>s.window='guess',
    s=>s.coverageStart=at(60),s=>s.omittedOpeningFrames=2,s=>s.frames[0].closeAt=at(61)]){
   const changed=structuredClone(source);edit(changed);assert.throws(()=>verify(changed,ctx));}
 const changed=structuredClone(source);changed.snapshots[0].observedAt=at(29);
 assert.throws(()=>verify(changed,ctx),/entry-snapshot-mismatch/);
});
test('observed window cannot hide cash-only evidence or promote itself to a full scheme even when no complete opening frame was omitted',()=>{
 const {source,ctx}=make();source.window='observed-session';
 const r=verify(source,ctx);assert.equal(r.omittedOpeningFrames,0);assert.equal(r.coverageWindow,'observed-session');
 const empty=make([packet(32,null)]);empty.source.window='observed-session';empty.source.frames=empty.source.frames.slice(1);
 assert.throws(()=>verify(empty.source,empty.ctx),/no-independent-market-benchmark/);
});
test('local coverage uses the same admitted KRW mark domain as paper replay',()=>{
 const {source,ctx}=make();
 source.frames[0].closePrices[a]=100000000;
 assert.equal(verify(source,ctx).localCloseMarks,4);
 for(const bad of [100000001,Number.MAX_SAFE_INTEGER]){
   source.frames[0].closePrices[a]=bad;
   assert.throws(()=>verify(source,ctx),/invalid-coverage-close-mark/);
 }
});
