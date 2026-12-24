import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {recordDecision} from '../lib/decision-audit.js';
import {inquireKisBalance,kisBalanceConfig,loadKrxReviewTickets} from '../lib/krx-broker.js';

const env={KIS_APP_KEY:'demo-key',KIS_APP_SECRET:'demo-secret',KIS_ACCOUNT_NO:'11223344'};
const held=(pdno,hldg_qty='10')=>({pdno,hldg_qty,ord_psbl_qty:hldg_qty,prpr:'71000'});
const auth={access_token:'test-token',token_type:'Bearer'};
test('KIS paper read endpoint paginates with fixed routes and does not return identifiers or credentials',async()=>{
  const calls=[];
  const result=await inquireKisBalance(kisBalanceConfig({...env,KIS_URL:'https://not-allowed.invalid'}),{pause:async()=>{},fetcher:async(url,op)=>{
    calls.push([url,op]);
    if(calls.length===1) return Response.json(auth);
    assert.equal(op.headers.authorization,'Bearer test-token');
    assert.equal(op.headers.tr_id,'VTTC8434R');
    assert.equal(url.searchParams.get('CANO'),'11223344');
    if(calls.length===2) return Response.json({rt_cd:'0',output1:[held('005930')],
      output2:[{dnca_tot_amt:'3000',tot_evlu_amt:'713000'}],ctx_area_fk100:' next ',ctx_area_nk100:'cursor'},{headers:{tr_cont:'M'}});
    assert.equal(op.headers.tr_cont,'N');
    assert.equal(url.searchParams.get('CTX_AREA_FK100'),'next');
    return Response.json({rt_cd:0,output1:[held('000660')],output2:[]},{headers:{tr_cont:'D'}});
  }});
  assert.deepEqual(calls.map(([u,o])=>[u.origin,u.pathname,o.method,o.redirect]),[
    ['https://openapivts.koreainvestment.com:29443','/oauth2/tokenP','POST','error'],
    ...Array(2).fill(['https://openapivts.koreainvestment.com:29443','/uapi/domestic-stock/v1/trading/inquire-balance','GET','error'])
  ]);
  assert.deepEqual(result.holdings.map(row=>row.symbol),['005930','000660']);
  assert.equal(result.totals.depositKrw,3000);
  assert.doesNotMatch(JSON.stringify(result),/11223344|demo-key|demo-secret|test-token/);
});

test('real host requires acknowledgment, and provider errors are redacted',async()=>{
  const real={...env,KIS_MODE:'real'};
  assert.throws(()=>kisBalanceConfig(real),/--real/);
  await assert.rejects(inquireKisBalance(kisBalanceConfig(real,{allowReal:true}),{fetcher:async(url,op)=>{
    assert.match(url.origin,/openapi\.koreainvestment\.com:9443$/);
    return url.pathname==='/oauth2/tokenP'?Response.json(auth):
      Response.json({rt_cd:'1',msg1:'account 11223344 returned demo-secret'});
  }}),error=>error.message.includes('잔고 조회 실패')&&!/11223344|demo-secret/.test(error.message));
});

test('KIS denies repeating cursors and never emits partial balances',async()=>{
  await assert.rejects(inquireKisBalance(kisBalanceConfig(env),{pause:async()=>{},fetcher:async url=>
    url.pathname==='/oauth2/tokenP'?Response.json(auth):
      Response.json({rt_cd:'0',output1:[],output2:[],ctx_area_fk100:'x'},{headers:{tr_cont:'M'}})
  }),/연속 조회 실패/);
});

test('review tickets accept only a fresh, manually validated ledger path, without submission fields',async()=>{
  const root=await mkdtemp(join(tmpdir(),'krx-broker-test-')), directory=join(root,'decisions');
  const checkedAt='2026-12-04T00:32:00.000Z',quoteAt='2026-12-04T00:30:00.000Z';
  const name=checkedAt.replaceAll(':','-')+'.json';
  const recordedAt='2026-12-04T00:33:00.000Z';
  const now=new Date('2026-12-04T00:40:00Z');
  const row={symbol:'005930',listingMarket:'KOSPI',sector:'반도체',route:'urgent',trigger:'price',quoteAt,
    currentBps:0,targetBps:800,riskReview:{targetBps:800,role:'독립 위험',verdict:'allow',origin:'krx:price:005930',note:'독립 반대 근거'},reason:'모의 테스트',invalidate:'새로운 시세',tradeCase:{
      grossEdgeBps:100,roundTripCostBps:30,horizonSessions:5,basis:'테스트: 관측 시점, 계산식 및 비용 근거'
    }};
  const result={version:1,market:'KRX',state:'complete',checkedAt,reviewPolicy:4,rows:[row]};
  try {
    await mkdir(directory);
    await writeFile(join(directory,name),JSON.stringify({recordedAt,result}));
    const review=await loadKrxReviewTickets(root,name,now);
    assert.equal(review.submission,false);
    assert.equal(review.expiresAt,'2026-12-04T01:00:00.000Z');
    assert.deepEqual(review.tickets,[{symbol:'005930',listingMarket:'KOSPI',direction:'비중 확대 검토',currentBps:0,targetBps:800,quoteAt}]);
    await assert.rejects(loadKrxReviewTickets(root,'../'+name,now),/파일명만/);
    await assert.rejects(loadKrxReviewTickets(root,name,new Date('2026-12-04T01:00:00Z')),/30분 이상/);
    await writeFile(join(directory,name),JSON.stringify({recordedAt,result:{...result,observationOnly:true}}));
    await assert.rejects(loadKrxReviewTickets(root,name,now),/수동 검증/);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('review tickets open the claim-scoped ledger name that kr:validate writes today, and only for its claimed symbols',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-claim-ticket-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const checkedAt='2026-12-30T00:32:00.000Z',quoteAt='2026-12-30T00:30:00.000Z',now=new Date('2026-12-30T00:40:00Z');
  const row={symbol:'005930',listingMarket:'KOSPI',sector:'반도체',route:'urgent',trigger:'price',quoteAt,
    currentBps:800,targetBps:400,riskReview:{targetBps:400,role:'독립 위험',verdict:'allow',origin:'krx:price:005930',note:'독립 반대 근거'},
    reason:'모의 테스트',invalidate:'새로운 시세',tradeCase:{grossEdgeBps:100,roundTripCostBps:30,horizonSessions:5,basis:'테스트: 관측 시점, 계산식 및 비용 근거'}};
  const result={version:1,market:'KRX',state:'complete',checkedAt,reviewPolicy:4,rows:[row]};
  const receipt={claimId:'01234-1',packetHash:'a'.repeat(64),claimedSymbols:['005930']};
  const file=await recordDecision(join(root,'decisions'),result,now,{freshOnly:true,claimScoped:true,beforeRecord:async()=>receipt});
  const name=basename(file);
  assert.match(name,/\.claim-01234-1\.json$/);
  const review=await loadKrxReviewTickets(root,name,now);
  assert.equal(review.submission,false);
  assert.deepEqual(review.tickets.map(x=>[x.symbol,x.targetBps]),[['005930',400]]);
  const save=(target,value)=>writeFile(join(root,'decisions',target),JSON.stringify({version:2,recordedAt:now.toISOString(),...receipt,result,...value}));
  await save(name,{claimedSymbols:['000660']});
  await assert.rejects(loadKrxReviewTickets(root,name,now),/수동 검증/);
  const other=name.replace('01234-1','01234-2');
  await save(other,{});
  await assert.rejects(loadKrxReviewTickets(root,other,now),/수동 검증/);
  await assert.rejects(loadKrxReviewTickets(root,name.replace('.claim-','.claim-../'),now),/파일명만/);
});
