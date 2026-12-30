// A deliberately narrow reconciliation exercise, not a broker fill feed.
// One synthetic account, one ordinary KRX order per day, no amendments.
import {inspectKisJournal,reconcileKisIntent} from './krx-kis-journal.js';
import {seoulDay} from './krx-universe.js';
import {krxPaperTime} from '../public/krx-paper-execution.js';

const rowFields=new Set(['ord_dt','ord_gno_brno','odno','orgn_odno','ord_tmd','pdno','sll_buy_dvsn_cd',
  'ord_dvsn_cd','excg_id_dvsn_cd','ord_unpr','ord_qty','tot_ccld_qty','tot_ccld_amt','rmn_qty','cncl_cfrm_qty','rjct_qty']);

function requireMatch(ok){
  if(!ok)throw Error('합성 주문·체결·보유 수량을 대조하지 못했습니다. 미해결 상태를 유지합니다.');
}
function units(s){
  requireMatch(typeof s==='string'&&/^\d{1,19}$/.test(s)&&Number.isSafeInteger(+s));
  return +s;
}

// Construct the counterparty's messages from scenario data, never from a pending
// intent. If the planner changes its side, price or quantity the exercise must fail.
export function syntheticKisFill({day,side,ordered,filled,before,after,cancelled=0,rejected=0}){
  requireMatch(side==='buy'||side==='sell');
  const number=side==='buy'?'0000000001':'0000000002',time='110401',price=70_000;
  const row={ord_dt:day.replaceAll('-',''),ord_gno_brno:'12345',odno:number,orgn_odno:'0000000000',
    ord_tmd:time,pdno:'005930',sll_buy_dvsn_cd:side==='buy'?'02':'01',ord_dvsn_cd:'00',excg_id_dvsn_cd:'KRX',
    ord_unpr:String(price),ord_qty:String(ordered),tot_ccld_qty:String(filled),tot_ccld_amt:String(filled*price),
    rmn_qty:String(ordered-filled-cancelled-rejected),cncl_cfrm_qty:String(cancelled),rjct_qty:String(rejected)};
  return {synthetic:true,day,before,after,
    acknowledgement:{rt_cd:'0',output:{KRX_FWDG_ORD_ORGNO:'12345',ODNO:number,ORD_TMD:time}},
    inquiry:{tr_cont:'D',rt_cd:'0',output1:[row],output2:{tot_ord_qty:String(ordered),tot_ccld_qty:String(filled)}}};
}

export function syntheticKisAcknowledgement(receipt){
  const ack=receipt?.acknowledgement,reference=ack?.output,tm=reference?.ORD_TMD;
  requireMatch(receipt?.synthetic===true&&ack?.rt_cd==='0'&&typeof receipt.day==='string'&&
    typeof reference?.ODNO==='string'&&/^\d{10}$/.test(reference.ODNO)&&units(reference.ODNO)>0&&
    typeof reference.KRX_FWDG_ORD_ORGNO==='string'&&/^\d{5}$/.test(reference.KRX_FWDG_ORD_ORGNO)&&
    units(reference.KRX_FWDG_ORD_ORGNO)>0&&typeof tm==='string'&&/^\d{6}$/.test(tm));
  const at=krxPaperTime(receipt.day+'T'+tm.slice(0,2)+':'+tm.slice(2,4)+':'+tm.slice(4)+'+09:00');
  requireMatch(Number.isFinite(at));
  return {state:'accepted',orderNo:reference.ODNO,branchNo:reference.KRX_FWDG_ORD_ORGNO,orderedAt:new Date(at).toISOString()};
}

// Classify a synthetic, already-projected H0STCNI9 record. The WebSocket wire,
// identity and session are outside this drill. Even a matching execution is
// only a prompt to reconcile, never evidence for incrementing the ledger.
const noticeKeys=new Set(['ODER_NO','OODER_NO','SELN_BYOV_CLS','RCTF_CLS','ODER_KIND','STCK_SHRN_ISCD','CNTG_QTY',
  'CNTG_UNPR','STCK_CNTG_HOUR','RFUS_YN','CNTG_YN','ACPT_YN','BRNC_NO','ODER_QTY','ORD_EXG_GB','ODER_PRC']);
export function classifySyntheticKisNotice(event,intent,ack,now){
  try{
    requireMatch(event?.synthetic===true&&event.trId==='H0STCNI9'&&ack?.state==='accepted'&&
      now instanceof Date&&Number.isFinite(+now)&&event.day===seoulDay(now)&&
      seoulDay(new Date(intent.checkedAt))===event.day&&['buy','sell'].includes(intent.side));
    const r=event.fields,t=r.STCK_CNTG_HOUR;
    requireMatch(Object.keys(r).length===noticeKeys.size&&Object.keys(r).every(k=>noticeKeys.has(k)&&typeof r[k]==='string')&&
      r.ODER_NO===ack.orderNo&&/^\d{10}$/.test(r.ODER_NO)&&units(r.ODER_NO)>0&&r.OODER_NO==='0000000000'&&
      r.BRNC_NO===ack.branchNo&&/^\d{5}$/.test(r.BRNC_NO)&&r.SELN_BYOV_CLS===(intent.side==='buy'?'02':'01')&&
      r.ORD_EXG_GB==='1'&&r.RCTF_CLS==='0'&&r.ODER_KIND==='00'&&r.STCK_SHRN_ISCD===intent.symbol&&
      units(r.ODER_QTY)===intent.shares&&units(r.ODER_PRC)===intent.limitKrw&&/^\d{6}$/.test(t));
    const at=krxPaperTime(event.day+'T'+t.slice(0,2)+':'+t.slice(2,4)+':'+t.slice(4)+'+09:00');
    requireMatch(Date.parse(intent.checkedAt)<=Date.parse(ack.orderedAt)&&Date.parse(ack.orderedAt)<=at&&at<=+now);
    if(r.CNTG_YN==='1'){
      requireMatch(['0','1'].includes(r.RFUS_YN)&&['1','2'].includes(r.ACPT_YN)&&
        units(r.CNTG_QTY)===0&&units(r.CNTG_UNPR)===0);
      return r.RFUS_YN==='1'?'rejection-notice':'receipt-notice';
    }
    requireMatch(r.CNTG_YN==='2'&&r.RFUS_YN==='0'&&r.ACPT_YN==='2'&&
      units(r.CNTG_QTY)>0&&units(r.CNTG_QTY)<=intent.shares&&units(r.CNTG_UNPR)===intent.limitKrw);
    return 'execution-notice';
  }catch{return 'unmatched-notice';}
}

// Do not resolve a timeout from a symbol/price match. Require an independent
// acknowledgement and the complete, matching daily query as well as the holdings.
export function reconcileSyntheticKisFill(folder,receipt,now){
  const pending=inspectKisJournal(folder,now).unresolved;
  requireMatch(pending&&receipt?.synthetic===true);
  const {day,acknowledgement:ack,inquiry,before,after}=receipt;
  const ref=syntheticKisAcknowledgement(receipt);
  requireMatch(inquiry?.rt_cd==='0'&&['D','E'].includes(inquiry.tr_cont)&&
    Array.isArray(inquiry.output1)&&inquiry.output1.length===1&&day===seoulDay(new Date(pending.checkedAt)));
  const row=inquiry.output1[0];
  requireMatch(row?.ord_dt===day.replaceAll('-','')&&Object.keys(row).every(k=>rowFields.has(k))&&
    row.ord_tmd===ack.output.ORD_TMD&&row.odno===ref.orderNo&&row.ord_gno_brno===ref.branchNo&&
    row.orgn_odno==='0000000000'&&row.pdno===pending.symbol&&
    row.excg_id_dvsn_cd==='KRX'&&row.ord_dvsn_cd==='00'&&row.sll_buy_dvsn_cd===(pending.side==='buy'?'02':'01')&&
    units(row.ord_unpr)===pending.limitKrw&&units(row.ord_qty)===pending.shares);
  const filled=units(row.tot_ccld_qty),amount=units(row.tot_ccld_amt),remaining=units(row.rmn_qty);
  const cancelled=units(row.cncl_cfrm_qty),rejected=units(row.rjct_qty);
  requireMatch(units(inquiry.output2?.tot_ord_qty)===pending.shares&&units(inquiry.output2?.tot_ccld_qty)===filled&&
    filled+remaining+cancelled+rejected===pending.shares&&(!rejected||rejected===pending.shares)&&
    (!cancelled||remaining===0)&&amount===filled*pending.limitKrw);
  requireMatch(before===pending.initialShares&&Number.isSafeInteger(after)&&after>=0&&
    after===before+(pending.side==='buy'?filled:-filled));
  const state=rejected?'rejected':cancelled?'cancelled':remaining===0?'filled':filled?'partial':'accepted';
  const proof={...ref,checkedAt:pending.checkedAt,symbol:row.pdno,side:pending.side,limitKrw:units(row.ord_unpr),
    shares:units(row.ord_qty),initialShares:before,filledShares:filled,state};
  const result=reconcileKisIntent(folder,pending.id,proof,now);
  return {state:result.state,filledShares:result.filledShares,addedShares:result.addedShares,heldShares:after};
}
