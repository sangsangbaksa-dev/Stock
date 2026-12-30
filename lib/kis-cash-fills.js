import {seoulDay} from './krx-universe.js';

const check=ok=>{if(!ok)throw Error('unconfirmed cash order');};
function integer(value){
  check(typeof value==='string'&&/^\d{1,19}$/.test(value)&&Number.isSafeInteger(Number(value)));
  return Number(value);
}

// A single domestic cash limit order. The transport must reject continuation
// headers (F/M) or expose tr_cont alongside the parsed KIS response.
export async function reconcile({request,account,order,now=new Date()}){
  const {day,orderNo,side,symbol,shares,price}=order;
  const midnight=Date.parse(day+'T00:00:00Z');
  const age=Date.parse(seoulDay(now)+'T00:00:00Z')-midnight;
  check(age>=0&&age<90*86400000&&new Date(midnight).toISOString().slice(0,10)===day);
  check(typeof account.cano==='string'&&/^\d{8}$/.test(account.cano)&&account.product==='01'&&['buy','sell'].includes(side)&&
    typeof symbol==='string'&&/^\d{6}$/.test(symbol)&&typeof orderNo==='string'&&/^\d{1,10}$/.test(orderNo)&&
    Number(orderNo)>0&&Number.isSafeInteger(shares)&&shares>0&&Number.isSafeInteger(price)&&price>0&&
    Number.isSafeInteger(shares*price));
  const date=day.replaceAll('-',''),direction=side==='buy'?'02':'01',odno=orderNo.padStart(10,'0');
  const response=await request({method:'GET',path:'/uapi/domestic-stock/v1/trading/inquire-daily-ccld',tr:'TTTC0081R',
    params:{CANO:account.cano,ACNT_PRDT_CD:account.product,INQR_STRT_DT:date,INQR_END_DT:date,
      SLL_BUY_DVSN_CD:direction,PDNO:symbol,ORD_GNO_BRNO:'',ODNO:odno,INQR_DVSN:'00',CCLD_DVSN:'00',
      INQR_DVSN_1:'',INQR_DVSN_3:'01',EXCG_ID_DVSN_CD:'KRX',CTX_AREA_FK100:'',CTX_AREA_NK100:''}});
  const {rt_cd,output1,output2,tr_cont,ctx_area_nk100,ctx_area_fk100}=response;
  check(rt_cd==='0'&&[undefined,'','D','E'].includes(tr_cont)&&
    (['D','E'].includes(tr_cont)||(!ctx_area_nk100?.trim()&&!ctx_area_fk100?.trim()))&&
    Array.isArray(output1)&&output1.length===1&&output2);
  const [row]=output1;
  check(row.ord_dt===date&&typeof row.odno==='string'&&/^\d{1,10}$/.test(row.odno)&&row.odno.padStart(10,'0')===odno&&
    row.pdno===symbol&&row.sll_buy_dvsn_cd===direction&&
    row.ord_dvsn_cd==='00'&&integer(row.ord_qty)===shares&&integer(row.ord_unpr)===price&&
    (row.orgn_odno===''||integer(row.orgn_odno)===0)&&[undefined,'','00000000'].includes(row.loan_dt));
  for(const key of ['excg_id_dvsn_cd','excg_id_dvsn_Cd'])if(Object.hasOwn(row,key))check(row[key]==='KRX');
  const filled=integer(row.tot_ccld_qty),amount=integer(row.tot_ccld_amt);
  const cancelled=integer(row.cnc_cfrm_qty??row.cncl_cfrm_qty);
  if(Object.hasOwn(row,'cncl_cfrm_qty'))check(integer(row.cncl_cfrm_qty)===cancelled);
  check(integer(row.rmn_qty)===0&&integer(row.rjct_qty)===0&&filled+cancelled===shares&&
    (cancelled?row.cncl_yn==='Y':['N',''].includes(row.cncl_yn)));
  check(integer(output2.tot_ord_qty)===shares&&integer(output2.tot_ccld_qty)===filled&&integer(output2.tot_ccld_amt)===amount);
  check(filled?amount>=filled&&(side==='buy'?amount<=price*filled:amount>=price*filled):amount===0);
  return {filled,amount};
}
