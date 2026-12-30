// Purely synthetic exercise. The only transport is this in-process fixture.
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadKisDecision} from './krx-kis-decision.js';
import {inspectKisJournal,recordKisOutcome,reserveKisIntent} from './krx-kis-journal.js';
import {planSyntheticKisWithLossCheck,syntheticLossLimits} from './krx-kis-loss.js';
import {kisPreviewLimits,planKisPreview} from './krx-kis-plan.js';
import {writeSyntheticKisDecision} from './krx-kis-synthetic-decision.js';
import {classifySyntheticKisNotice,reconcileSyntheticKisFill,syntheticKisAcknowledgement,syntheticKisFill} from './krx-kis-synthetic-fill.js';
import {inquireKisVtsSnapshot} from './krx-kis-vts.js';
import {readKrxOperatingCalendar} from './krx-market-calendar.js';

const fakeAccount=Object.freeze({KIS_MODE:'paper',KIS_ACCOUNT_PRODUCT:'01',KIS_ACCOUNT_NO:'00000000',
  KIS_APP_KEY:'offline-fixture',KIS_APP_SECRET:'offline-fixture'});
const {maxOrdersPerDay,maxDailyKrw}=kisPreviewLimits;
const dayLimits={maxOrdersPerDay,maxDailyKrw};
const symbol='005930';
const check=ok=>{if(!ok)throw Error('합성 예비 실행이 예상과 다릅니다.');};

// These fixtures intentionally use the REST field names. The demo exercises the
// real read parser and never falls through to the host's fetch implementation.
export function syntheticKisTransport(side='buy',{day='2026-12-04',cash=side==='sell'?3220000:4000000,
  shares=side==='sell'?4:0,halted=false}={}){
  const equity=String(cash+shares*70000),deposit=String(cash);
  const tomorrow=new Date(Date.parse(day)+86_400_000).toISOString().slice(0,10);
  const calls=[];
  async function fetcher(url,options){
    check(url.origin==='https://openapivts.koreainvestment.com:29443'&&options.redirect==='error');
    const tr=options.headers.tr_id;
    if(options.method==='POST'){
      check(url.pathname==='/oauth2/tokenP'&&!calls.length);
      calls.push('oauth');
      return Response.json({token_type:'Bearer',access_token:'offline-fixture',
        expires_in:86400,access_token_token_expired:tomorrow+' 11:04:00'});
    }
    check(options.method==='GET');
    calls.push(tr);
    const payload={
      VTTC8434R:{output1:shares?[{pdno:symbol,hldg_qty:String(shares),ord_psbl_qty:String(shares),prpr:'70000',
        evlu_amt:String(shares*70000),trad_dvsn_name:'현금',loan_amt:'0',stln_slng_chgs:'0'}]:[],
        output2:[{dnca_tot_amt:deposit,nxdy_excc_amt:deposit,prvs_rcdl_excc_amt:deposit,evlu_amt_smtl_amt:String(shares*70000),
          tot_evlu_amt:equity,tot_loan_amt:'0',tot_stln_slng_chgs:'0'}]},
      VTTC0081R:{output1:[],output2:{tot_ord_qty:'0',tot_ccld_qty:'0'}},
      FHKST01010100:{output:{stck_shrn_iscd:symbol,stck_prpr:'70000',stck_llam:'49000',stck_mxpr:'91000',
        aspr_unit:'100',hts_deal_qty_unit_val:'1',iscd_stat_cls_code:'55',temp_stop_yn:halted?'Y':'N',vi_cls_code:'N',
        invt_caful_yn:'N',mrkt_warn_cls_code:'00',short_over_yn:'N',sltr_yn:'N',mang_issu_cls_code:'N'}},
      FHKST01010200:{output1:{new_mkop_cls_code:'20',aspr_acpt_hour:'110400'},
        output2:{stck_shrn_iscd:symbol,stck_prpr:'70000',vi_cls_code:'N'}},
      FHKST03010200:{output1:{stck_prpr:'70000'},
        output2:[{stck_bsop_date:day.replaceAll('-',''),stck_cntg_hour:'110400',stck_prpr:'70000'}]},
      VTTC8908R:{output:{nrcvb_buy_amt:deposit,nrcvb_buy_qty:url.searchParams.get('ORD_DVSN')==='00'?'45':'35'}}
    };
    check(Object.hasOwn(payload,tr));
    return Response.json({rt_cd:'0',...payload[tr]},{headers:{tr_cont:'D',tr_id:tr}});
  }
  return {fetcher,calls};
}

// Non-routable examples: no account fields, authorization, URL or order transport.
function illustrateCashFields(plan){
  check(plan.source==='synthetic'&&plan.state==='preview'&&plan.submission===false);
  const {intent}=plan,sell=intent.side==='sell';
  return {trId:sell?'VTTC0011U':'VTTC0012U',PDNO:intent.symbol,ORD_DVSN:'00',ORD_QTY:String(intent.shares),
    ORD_UNPR:String(intent.limitKrw),EXCG_ID_DVSN_CD:'KRX',...(sell?{SLL_TYPE:'01'}:{})};
}

function exerciseNotices(folder,intent,reference,now){
  const sell=intent.side==='sell';
  const receipt={synthetic:true,trId:'H0STCNI9',day:'2026-12-04',fields:{
    ODER_NO:sell?'0000000002':'0000000001',OODER_NO:'0000000000',SELN_BYOV_CLS:sell?'01':'02',RCTF_CLS:'0',
    ODER_KIND:'00',STCK_SHRN_ISCD:'005930',CNTG_QTY:'0',CNTG_UNPR:'0',STCK_CNTG_HOUR:'110401',RFUS_YN:'0',
    CNTG_YN:'1',ACPT_YN:'1',BRNC_NO:'12345',ODER_QTY:'4',ORD_EXG_GB:'1',ODER_PRC:'70000'}};
  const execution={...receipt,fields:{...receipt.fields,CNTG_YN:'2',ACPT_YN:'2',
    STCK_CNTG_HOUR:'110402',CNTG_QTY:'1',CNTG_UNPR:'70000'}};
  const signals=[receipt,execution,execution].map(e=>classifySyntheticKisNotice(e,intent,reference,now));
  check(reference?signals.join(',')==='receipt-notice,execution-notice,execution-notice':
    signals.every(s=>s==='unmatched-notice'));
  const pending=inspectKisJournal(folder,now).unresolved;
  check(pending.filledShares===0&&pending.state===(reference?'accepted':'unknown'));
  return {signals,sharesBookedBeforeReconciliation:pending.filledShares};
}

function exerciseJournal(folder,intent,now,dropAck){
  const reserve=(order,at=now)=>reserveKisIntent(folder,order,at,dayLimits);
  const {id,state}=reserve(intent);
  const fixture={day:'2026-12-04',side:dropAck?'sell':'buy',ordered:4,before:dropAck?4:0};
  const first=syntheticKisFill({...fixture,filled:1,after:dropAck?3:1});
  check(state==='reserved');
  const ackAt=new Date(+now+2000);
  const reference=dropAck?null:syntheticKisAcknowledgement(first);
  const ack=recordKisOutcome(folder,id,reference??{state:'unknown'},ackAt);
  check(ack.filledShares===0&&inspectKisJournal(folder,ackAt).unresolved?.state===ack.state);
  const retry=reserve({...intent,shares:intent.shares-1},ackAt);
  const other=reserve({...intent,symbol:'000660',side:'buy',initialShares:0},ackAt);
  check(retry.state==='duplicate'&&other.state==='unresolved');
  const notices=exerciseNotices(folder,intent,reference,new Date(+now+3000));
  const firstAt=new Date(+now+5000),finalAt=new Date(+now+10000);
  const partial=reconcileSyntheticKisFill(folder,first,firstAt);
  check(inspectKisJournal(folder,firstAt).unresolved?.filledShares===1);
  const terminal=reconcileSyntheticKisFill(folder,syntheticKisFill({...fixture,
    filled:dropAck?1:4,after:dropAck?3:4,cancelled:dropAck?3:0}),finalAt);
  const journal=inspectKisJournal(folder,finalAt);
  check(journal.count===1&&!journal.unresolved&&journal.dayNotionalKrw===intent.shares*intent.limitKrw&&
    reserve(intent,finalAt).state==='duplicate');
  return {states:[state,ack.state,partial.state,terminal.state],simulatedFilledShares:terminal.filledShares,
    sameDecision:retry.state,whileUnresolved:other.state,reservations:journal.count,remainingUnresolved:0,notices};
}

function exerciseStops(input){
  const reasons=[];
  for(const [reason,change] of [
    ['stop-switch',x=>x.stopped=true],
    ['market-closed',x=>x.calendar[x.snapshot.day]=null],
    ['expired-decision',x=>x.now=new Date(x.decision.expiresAt)],
    ['stale-snapshot',x=>x.now=new Date(+x.now+31_000)],
    ['market-risk',x=>x.snapshot.quote.halted=true],
    ['open-orders',x=>Object.assign(x.snapshot.orders,{openCount:1,totalCount:1})],
    ['insufficient-cash',x=>x.snapshot.buyingPower.shares=0],
    ['cash-or-exposure-limit',x=>x.snapshot.totals.nextDayDepositKrw=0],
    ['balance-total-mismatch',x=>x.snapshot.totals.securitiesKrw=1],
    ['price-moved',x=>x.snapshot.quote.lastKrw=72000],
    ['snapshot-mismatch',x=>x.snapshot.mode='real']
  ]){
    const copy=structuredClone(input);change(copy);
    const result=planKisPreview(copy);
    check(result.state==='blocked'&&result.reason===reason&&!result.intent);
    reasons.push(reason);
  }
  return reasons;
}

function lossHistory(snapshot,openingKrw,transferKrw=0,intermediateKrw){
  const point=(sequence,hour,equityKrw,netTransferKrw=0)=>({sequence,equityKrw,netTransferKrw,
    at:new Date(snapshot.day+'T'+hour+':00:00+09:00').toISOString()});
  const history=[point(1,'09',openingKrw)];
  if(intermediateKrw!==undefined)history.push(point(2,'10',intermediateKrw));
  history.push({sequence:history.length+1,at:snapshot.queriedAt,equityKrw:snapshot.totals.accountValuationKrw,
    netTransferKrw:transferKrw});
  return history;
}

function exerciseLossStops(input){
  const results={};
  for(const [label,expected,opening,transfer,middle] of [
    ['dayLoss','daily-loss-stop',4200000,0],
    ['drawdownFromGain','drawdown-stop',4000000,0,4300000],
    ['recoveredAfterBreach','daily-loss-stop',4000000,0,3879999],
    ['depositMasksLoss','daily-loss-stop',4000000,120000],
    ['costTouchesLimit','daily-loss-stop',4000000,119440],
    ['oneWonInside','preview',4000000,119439],
    ['withdrawalOnly','preview',4200000,-200000]
  ]){
    const history=lossHistory(input.snapshot,opening,transfer,middle);
    const result=planSyntheticKisWithLossCheck(input,history);
    check((result.reason??result.state)===expected&&Boolean(result.intent)===(expected==='preview'));
    results[label]=expected;
  }
  return {limits:syntheticLossLimits,results};
}

export async function syntheticKisCycle(folder,side,scenario={}){
  const {decisionName,now}=await writeSyntheticKisDecision(folder,side,scenario);
  const decision=await loadKisDecision(folder,decisionName,now),calendar=await readKrxOperatingCalendar(folder);
  check(decision.synthetic&&decision.side===side);
  const {calls,fetcher}=syntheticKisTransport(side,scenario);
  const snapshot=await inquireKisVtsSnapshot(fakeAccount,{symbol:decision.symbol},{fetcher,now:()=>now,pause:async()=>{}});
  const input={decision,snapshot,source:'synthetic',calendar,now,stopped:false};
  const opening=scenario.openingKrw??(side==='buy'?4000000:3500000);
  const history=lossHistory(snapshot,opening);
  return {input,calls,plan:planSyntheticKisWithLossCheck(input,history),now};
}

async function runSide(side){
  const folder=await mkdtemp(join(tmpdir(),'stock-kis-demo-'));
  try{
    const {input,calls,plan,now}=await syntheticKisCycle(folder,side);
    check(plan.state==='preview'&&plan.intent.shares===4&&plan.notionalKrw===280000&&plan.costReserveKrw===560);
    const fields=illustrateCashFields(plan);
    const initialShares=input.snapshot.holdings.find(h=>h.symbol===plan.intent.symbol)?.shares??0;
    return {side,asOf:now.toISOString(),simulatedReadSteps:calls,exampleFields:fields,
      notionalKrw:plan.notionalKrw,costReserveKrw:plan.costReserveKrw,
      journal:exerciseJournal(folder,{...plan.intent,initialShares},now,side==='sell'),
      ...(side==='buy'?{blockedAsExpected:exerciseStops(input),lossDrill:exerciseLossStops(input)}:{})};
  }finally{
    // This freshly-created temp directory contains only our own synthetic data.
    await rm(folder,{recursive:true,force:true});
  }
}

export async function rehearseKis(){
  const buy=await runSide('buy'),sell=await runSide('sell');
  return {version:1,kind:'kis-offline-rehearsal',source:'synthetic',state:'passed',
    networkRequests:0,credentialRead:false,submission:false,liveTrading:false,
    note:'서로 독립적인 합성 매수·매도 사례입니다. 모의 서버 접속, 실제 체결 및 수익 검증은 포함하지 않습니다.',
    cases:[buy,sell]};
}
