// Caller authenticates a single intent, verifies the KRX stock master, trading
// window, exposure and loss limits, then durably reserves the intent before POST.
// request must use the KIS production host without redirects or retries.
const base='/uapi/domestic-stock/v1/trading/';
const positive=n=>Number.isSafeInteger(n)&&n>0;
const tick=n=>n<2000?1:n<5000?5:n<20000?10:n<50000?50:n<200000?100:n<500000?500:1000;
function check(ok){if(!ok)throw Error('KIS_CASH_BLOCKED');}
function number(raw){
  check(typeof raw==='string'&&/^\d{1,19}$/.test(raw)&&Number.isSafeInteger(+raw));
  return +raw;
}
function output(result){
  check(result?.rt_cd==='0'&&[undefined,'','D','E'].includes(result.tr_cont));
  const value=result.output;
  check(value&&typeof value==='object'&&(!Array.isArray(value)||value.length===1));
  return Array.isArray(value)?value[0]:value;
}

export async function submitCash({request,account,side,symbol,shares,price,route='KRX'}){
  const {cano,product}=account??{},buy=side==='buy';
  check(typeof request==='function'&&typeof cano==='string'&&/^\d{8}$/.test(cano)&&product==='01');
  check((buy||side==='sell')&&typeof symbol==='string'&&/^\d{6}$/.test(symbol)&&symbol!=='000000');
  check(positive(shares)&&positive(price)&&price%tick(price)===0&&shares*price<=(buy?(route==='SOR'&&shares===1?1200000:1000000):10000000));
  check(route==='KRX'||route==='SOR');
  const common={CANO:cano,ACNT_PRDT_CD:product,PDNO:symbol};
  try{
    // KIS recommends 01 for the inquiry to reflect margin requirements.
    // Only no-receivable figures count. The actual order is always limit (00).
    const available=output(await request(buy?{
      method:'GET',path:base+'inquire-psbl-order',tr:'TTTC8908R',
      params:{...common,ORD_UNPR:String(price),ORD_DVSN:'01',CMA_EVLU_AMT_ICLD_YN:'N',OVRS_ICLD_YN:'N'}
    }:{method:'GET',path:base+'inquire-psbl-sell',tr:'TTTC8408R',params:{...common}}));
    if(buy){
      if(Object.hasOwn(available,'pdno'))check(available.pdno===symbol);
      check(number(available.nrcvb_buy_amt)>=price*shares&&number(available.nrcvb_buy_qty)>=shares);
    }else{
      check(available.pdno===symbol&&number(available.cblc_qty)>=shares&&number(available.ord_psbl_qty)>=shares);
    }
  }catch{throw Error('KIS_CASH_BLOCKED');}
  try{
    const receipt=output(await request({
      method:'POST',path:base+'order-cash',tr:buy?'TTTC0012U':'TTTC0011U',
      params:{...common,ORD_DVSN:'00',ORD_QTY:String(shares),ORD_UNPR:String(price),
        EXCG_ID_DVSN_CD:route,SLL_TYPE:buy?'':'01',CNDT_PRIC:''}
    }));
    const keys=Object.keys(receipt).filter(k=>k.toUpperCase()==='ODNO');
    check(keys.length===1&&['ODNO','odno'].includes(keys[0]));
    const id=receipt[keys[0]];
    check(number(id)>0&&id.length<=10);
    return {orderNo:id.padStart(10,'0')};
  }catch{
    // Lost acknowledgements require broker reconciliation, never resubmission.
    throw Error('KIS_CASH_UNCONFIRMED');
  }
}
