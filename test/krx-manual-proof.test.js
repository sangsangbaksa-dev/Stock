import {krxEntryPolicy} from '../lib/krx-universe.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {checkKrxScaleApprovals,pinKrxIndependentEvidence,prepareKrxScaleApproval,
  validateKrxIndependentBasis} from '../lib/krx-manual-proof.js';
import {priceOrigin} from '../public/trade-case.js';
import {quietDaily} from './fixtures/krx-quiet-daily.js';

const symbol='005930', another='000660', day='2026-12-04';
const checkedAt=day+'T00:32:00Z', quoteAt=day+'T00:30:00Z', now=new Date(day+'T00:36:00Z');
const filingId='20261204000001', claimId='100-1', independentId='krx:opendart:'+filingId;
const priceId=priceOrigin(symbol);
const filing={symbol,filingId,corpCode:'00000100',publishedDate:day,title:'주요 사업 공시',
  url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId};
const snapshot={version:1,source:'OpenDART',day,checkedAt:day+'T00:29:00Z',complete:true,currentMaterial:[filing]};
const rawRows=[{symbol,route:'skip',currentBps:800,quoteAt,listingMarket:'KOSPI'}];
const pinned=()=>pinKrxIndependentEvidence(rawRows,[snapshot],checkedAt);
const packet={daily:[quietDaily(symbol)],universe:{dates:{KOSPI:day}},entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}},draft:{checkedAt,rows:rawRows},priceEvidenceIds:{[symbol]:priceId},independentEvidence:pinned()};
const raw=JSON.stringify(packet);
const receipt={claimId,packetHash:createHash('sha256').update(raw).digest('hex'),claimedSymbols:[symbol]};
const votes=['증거','위험','반론'].map(voter=>({voter,action:'buy',origins:[priceId]}));
const changed={...rawRows[0],route:'debate',targetBps:900,votes,
  evidenceBasis:{priceId,independentId,support:'공시의 확인 사항을 시세와 별도로 확인'}};
const result={checkedAt,rows:[changed]};
const requested={claimId,symbol,minTargetBps:875,maxTargetBps:925,reviewNote:'위험 검토 결과를 범위로 확인'};

test('different votes citing only one quote or a syndicated URL cannot provide independent official evidence',()=>{
  assert.throws(()=>validateKrxIndependentBasis({...packet,independentEvidence:{}},result),/별도로/);
  assert.throws(()=>validateKrxIndependentBasis(packet,{checkedAt,rows:[{...changed,evidenceBasis:{...changed.evidenceBasis,independentId:priceId}}]}),/별도로/);
  assert.throws(()=>validateKrxIndependentBasis(packet,{checkedAt,rows:[{...changed,evidenceBasis:{...changed.evidenceBasis,independentId:'https://n.news.naver.com/example'}}]}),/공식 공시/);
  assert.doesNotThrow(()=>validateKrxIndependentBasis(packet,result));
});
test('pin only issuer-linked disclosures observed before the decision, without conflicting or duplicate entries',()=>{
  assert.equal(pinned()[symbol][0].id,independentId);
  for (const bad of [
    {...snapshot,checkedAt:day+'T00:33:00Z'},
    {...snapshot,source:'news'},
    {...snapshot,conflicts:[symbol]},
    {...snapshot,currentMaterial:[filing,filing]},
    {...snapshot,currentMaterial:[{...filing,symbol:another}]},
    {...snapshot,currentMaterial:[{...filing,url:'https://n.news.naver.com/fake'}]},
  ]) assert.deepEqual(pinKrxIndependentEvidence(rawRows,[bad],checkedAt),{});
});
test('ordinary upsize cannot pass on risk hold or exceed a separately pinned local range',async()=>{
  const proof=prepareKrxScaleApproval(raw,requested,receipt,now);
  await checkKrxScaleApprovals('/local',result,receipt,now,async()=>proof);
  for (const fake of [
    {checkedAt,rows:[{...changed,targetBps:3000}]},
    {checkedAt,rows:[{...changed,targetBps:850}]},
  ]) await assert.rejects(checkKrxScaleApprovals('/local',fake,receipt,now,async()=>proof),/범위를 벗어났거나/);
  const riskHold={checkedAt,rows:[{...changed,votes:[
    votes[0],votes[2],{...votes[1],action:'hold'},
  ]}]};
  await assert.rejects(checkKrxScaleApprovals('/local',riskHold,receipt,now,async()=>proof),/위험 의견이 유지/);
  // 위험 배심이 동의해도 한 명이라도 유지·반대·미응답이면 확대하지 않는다.
  for(const split of [[votes[0],votes[1]],[votes[1],votes[2]],[votes[0],votes[1],{...votes[2],action:'hold'}],
    [{...votes[0],action:'sell'},votes[1],votes[2]]]) {
    await assert.rejects(checkKrxScaleApprovals('/local',{checkedAt,rows:[{...changed,votes:split}]},receipt,now,async()=>proof),/세 배심/);
  }
  // 축소는 전원 일치를 요구하지 않는다.
  await checkKrxScaleApprovals('/local',{checkedAt,rows:[{...changed,targetBps:changed.currentBps-1,votes:[votes[0],votes[1]].map(v=>({...v,action:'sell'}))}]},receipt,now,async()=>null);
  await assert.rejects(checkKrxScaleApprovals('/local',result,receipt,now,async()=>({...proof,packetHash:'b'.repeat(64)})),/범위를 벗어났거나/);
  await assert.rejects(checkKrxScaleApprovals('/local',result,receipt,new Date(day+'T01:07:00Z'),async()=>proof),/범위를 벗어났거나/);
  assert.throws(()=>prepareKrxScaleApproval(raw,{...requested,maxTargetBps:3001},receipt,now),/30% 이하/);
});

test('no independent scale approval is issued for excluded or legacy entry evidence',()=>{
  for(const record of [undefined,{...packet.entryEligibility[symbol],block:'시장경보 지정'}]){
    const input=JSON.stringify({...packet,entryEligibility:{[symbol]:record}});
    const pinned={...receipt,packetHash:createHash('sha256').update(input).digest('hex')};
    assert.throws(()=>prepareKrxScaleApproval(input,requested,pinned,now),/위험 상태 확인/);
  }
});
