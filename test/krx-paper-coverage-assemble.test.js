import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {krxEntryPolicy} from '../lib/krx-universe.js';
import {krxReviewPolicy} from '../public/trade-case.js';
import {assembleKrxPaperCoverageDay as assemble} from '../lib/krx-paper-coverage-assemble.js';
const day='2026-12-07',a='000001',b='000002',base=Date.parse(day+'T00:00:00Z');
const at=(m)=>new Date(base+m*60000).toISOString();
const stamp=bytes=>createHash('sha256').update(bytes).digest('hex');
const pin=x=>{const bytes=Buffer.from(JSON.stringify(x)+'\n');return {bytes,sha256:stamp(bytes)};};
const grant={version:1,provider:'kis-openapi',scope:'domestic-minute-local-paper-analysis',validFrom:day,validThrough:'2026-12-10',
  authorizationRef:'TEST-PRIVATE-REF',symbols:[a,b],externalModel:false,orders:false};
function packet(m,symbol){
 const slot=at(Math.floor(m/30)*30),checkedAt=at(m),holdings=[{symbol,sector:'fixture',paperBps:800}];
 return {reviewPolicy:krxReviewPolicy,draft:{version:1,state:'complete',market:'KRX',checkedAt,reviewPolicy:krxReviewPolicy,
    rows:[{symbol,sector:'fixture',listingMarket:'KOSPI',quoteAt:slot,currentBps:800}]},issues:[],
    entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}},
    universe:{dates:{KOSPI:day,KOSDAQ:day,KONEX:day}},paperBasket:{type:'equal-weight-paper-reference',targetHoldings:10,
     cashBps:9200,holdings},paperReplaySnapshot:{holdings,observedAt:at(m+0.2),universeAsOf:at(m+0.1)}};
}
const time=m=>new Date(base+9*3600000+m*60000).toISOString().slice(11,16);
function capture(m,symbol,change=()=>{}){
 const prices=symbol===a?1000:4000,fromLabel=time(m),last=time(m+29).replace(':','')+'00';
 const rows=Array.from({length:30},(_,i)=>({stck_bsop_date:day.replaceAll('-',''),stck_cntg_hour:time(m+i).replace(':','')+'00',
     stck_oprc:String(prices+i),stck_hgpr:String(prices+i+4),stck_lwpr:String(prices+i-1),stck_prpr:String(prices+i+2),cntg_vol:'7'})).reverse();
 const raw={version:1,kind:'kis-minute-capture',source:'operator-export',symbol,day,fromLabel,pages:[
   {trId:'FHKST03010230',request:{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol,FID_INPUT_DATE_1:day.replaceAll('-',''),
     FID_INPUT_HOUR_1:last,FID_PW_DATA_INCU_YN:'N',FID_FAKE_TICK_INCU_YN:''},receivedAt:at(m+30.1),response:{rt_cd:'0',output2:rows}}]};
 change(raw);return {symbol,fromLabel,...pin(raw)};
}
const build=()=>({purpose:'offline-kis-close-coverage',day,session:{open:'09:00',close:'10:30'},deadline:at(540),asOf:new Date(at(100)),
 grant:structuredClone(grant),scannerPackets:[pin(packet(32,a)),pin(packet(62,b))],
 captures:[capture(60,b),capture(30,a),capture(60,a)]});
test('out-of-order stored quote files + two exact scanner originals produce only explicit observed-session marks; no calls or payload leakage',t=>{
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('network forbidden');}),input=build();
 const out=assemble(input);assert.equal(fetch.mock.callCount(),0);assert.equal(out.receipt.window,'observed-session');
 assert.equal(out.check.omittedOpeningFrames,1);assert.equal(out.check.checkedFrames,2);assert.equal(out.check.localCloseMarks,3);
 assert.deepEqual(out.receipt.frames,[{at:at(30),closeAt:at(60),closePrices:{[a]:1031}},
      {at:at(60),closeAt:at(90),closePrices:{[a]:1031,[b]:4031}}]);
 assert.equal(out.networkRequests,0);assert.equal(out.actualFillsVerified,false);assert.equal(out.check.profitLossVerified,false);
 assert.doesNotMatch(JSON.stringify(out),/TEST-PRIVATE-REF|cntg_vol|FID_INPUT|openVolume|slippage|initialKrw|appsecret/);
 assert.equal(input.scannerPackets[0].sha256,out.receipt.entryProofs[0].packetSha256);
});
test('recorded allowance required for day, present clock, retrieval, exact symbols; broker/model scopes, extra identifiers and missing path cannot authorize assembly',()=>{
 for(const edit of [i=>i.purpose='auto',i=>i.key='example',i=>i.grant.externalModel=true,i=>i.grant.orders=true,
   i=>i.grant.symbols=[a],i=>i.grant.validFrom='2026-12-08',i=>i.grant.validThrough='2026-12-06',i=>i.asOf=new Date('2026-12-11T01:00:00Z'),
   i=>i.captures[0].symbol='000003',i=>i.grant.authorizationRef='']){const v=build();edit(v);assert.throws(()=>assemble(v));}
 const i=build();i.asOf=new Date(day+'T00:15:00Z');assert.throws(()=>assemble(i),/outside-assembly-window/);
});
test('same-day slot, all 30 labels including a priced final trade, original data and current grant scope are indispensable',()=>{
 for(const edit of [r=>r.source='synthetic',r=>r.symbol=b,r=>r.day='2026-12-06',r=>r.pages[0].response.output2.pop(),
   r=>r.pages[0].receivedAt=at(101),r=>r.pages[0].request.FID_INPUT_HOUR_1='100000',
   r=>r.pages[0].response.output2[0].cntg_vol='0',r=>r.pages[0].response.output2.forEach(x=>x.cntg_vol='0'),
   r=>r.pages[0].response.output2[0].stck_hgpr='1',r=>r.pages[0].response.extra='not-a-stored-quote',r=>r.pages[0].response.output2[2].other='private',r=>r.pages.push(structuredClone(r.pages[0])),
   r=>r.pages[0].response.output2.push(structuredClone(r.pages[0].response.output2[0]))]){
   const v=build();v.captures[1]=capture(30,a,edit);assert.throws(()=>assemble(v));}
 const stalled=build();stalled.captures[1]=capture(30,a,r=>r.pages[0].response.output2[0].cntg_vol='0');
 assert.throws(()=>assemble(stalled),/no-traded-terminal-label/);
 const synthetic=build(),text=Buffer.from(synthetic.captures[0].bytes);synthetic.captures[0].bytes=Buffer.concat([text,Buffer.from(' ')]);
 assert.throws(()=>assemble(synthetic),/invalid-assembly-original/);
});
test('dropping an existing frame or previously held name, extra symbol, blocked or unsorted packets all fail closed',()=>{
 for(const edit of [v=>v.captures.pop(),v=>v.captures.push(v.captures[0]),v=>v.captures.push(capture(30,b)),
   v=>v.captures.push(capture(0,a)),v=>v.scannerPackets.reverse(),v=>v.scannerPackets[1].sha256='0'.repeat(64),
   v=>{const p=packet(32,a);p.entryEligibility[a].block='시장경보';v.scannerPackets[0]=pin(p);}]){
     const v=build();edit(v);assert.throws(()=>assemble(v));}
});
test('a separate hypothetical timely opening proof yields full closing-input coverage, still no return or execution statement',()=>{
 const i=build();i.scannerPackets[0]=pin(packet(2,a));i.captures.push(capture(0,a));
 const out=assemble(i);assert.ok(!Object.hasOwn(out.receipt,'window'));assert.equal(out.check.coverageWindow,'full-session');
 assert.equal(out.check.profitLossVerified,false);assert.equal(out.check.officialQuoteProvenance,'not-verified');
});
