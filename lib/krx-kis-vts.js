// One private VTS snapshot. Only token issuance and the fixed GETs below are reachable.
import {setTimeout as delay} from 'node:timers/promises';
import {krxSymbol} from '../public/krx-result.js';
import {readKisResponse} from './krx-kis-input.js';
import {kisBalanceConfig} from './krx-broker.js';
import {seoulDay} from './krx-universe.js';

const vts='https://openapivts.koreainvestment.com:29443';
const trading='/uapi/domestic-stock/v1/trading/',quotes='/uapi/domestic-stock/v1/quotations/';
const balance={path:trading+'inquire-balance',tr:'VTTC8434R',stage:'balance',pageSize:20};
const daily={path:trading+'inquire-daily-ccld',tr:'VTTC0081R',stage:'orders',pageSize:15};
const price={path:quotes+'inquire-price',tr:'FHKST01010100',stage:'price'};
const book={path:quotes+'inquire-asking-price-exp-ccn',tr:'FHKST01010200',stage:'session'};
const minute={path:quotes+'inquire-time-itemchartprice',tr:'FHKST03010200',stage:'minute'};
const power={path:trading+'inquire-psbl-order',tr:'VTTC8908R',stage:'power'};
const labels={config:'설정',auth:'인증',balance:'잔고',orders:'당일 주문·체결',price:'현재가',
  session:'장 운영 상태',minute:'당일 분봉',power:'현금 매수가능',clock:'조회 시간'};
const maxMs=30_000,maxQuoteMs=15_000,maxLabelMs=120_000;
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const digits=(s,size)=>typeof s==='string'&&s.length<=size&&/^\d+$/.test(s);
function requireValid(ok){if(!ok)throw Error('Invalid VTS snapshot');}
function integer(s,size=19){
  requireValid(digits(s,size)&&Number.isSafeInteger(Number(s)));
  return Number(s);
}

function validateToken(auth,startMs){
  requireValid(!Object.hasOwn(auth,'error_code')&&!Object.hasOwn(auth,'error')&&[undefined,'0'].includes(auth.rt_cd)&&
    typeof auth.access_token==='string'&&/^[\x21-\x7e]{1,4096}$/.test(auth.access_token)&&
    typeof auth.token_type==='string'&&auth.token_type.toLowerCase()==='bearer');
  const ttl=typeof auth.expires_in==='number'?auth.expires_in:integer(auth.expires_in,10);
  const expires=auth.access_token_token_expired;
  requireValid(Number.isSafeInteger(ttl)&&ttl>maxMs/1000&&typeof expires==='string'&&
    /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(expires));
  // A new POST can return a previously issued token. Check its actual KST expiry too.
  const expiryMs=Date.parse(expires.replace(' ','T')+'+09:00');
  requireValid(expiryMs>startMs+maxMs&&new Date(expiryMs+9*3600_000).toISOString().slice(0,19).replace('T',' ')===expires);
}

async function* pages(get,route,params){
  let fk='',nk='';
  const seen=new Set();
  for(let page=0;page<10;page++){
    const {body,cont}=await get(route,{...params,CTX_AREA_FK100:fk,CTX_AREA_NK100:nk},page>0);
    requireValid(Array.isArray(body.output1)&&body.output1.length<=route.pageSize);
    if(cont==='D'||cont==='E'){
      yield body;
      return;
    }
    requireValid((cont==='F'||cont==='M')&&body.output1.length>0);
    fk=body.ctx_area_fk100;
    nk=body.ctx_area_nk100;
    requireValid([fk,nk].every(s=>typeof s==='string'&&/^[\x20-\x7e]{0,100}$/.test(s)));
    const key=fk.trim()+'\n'+nk.trim();
    requireValid(key!=='\n'&&!seen.has(key));
    seen.add(key);
    yield body;
  }
  throw Error('Incomplete VTS pagination');
}

async function readBalance(get,account){
  const params={...account,AFHR_FLPR_YN:'N',OFL_YN:'',INQR_DVSN:'01',UNPR_DVSN:'01',
    FUND_STTL_ICLD_YN:'N',FNCG_AMT_AUTO_RDPT_YN:'N',PRCS_DVSN:'00'};
  const symbols=new Set(),holdings=[];
  let totals,invested=0n;
  for await(const {output1,output2} of pages(get,balance,params)){
    requireValid(Array.isArray(output2)&&output2.length<=1);
    for(const row of output2){
      const next={depositKrw:integer(row.dnca_tot_amt),nextDayDepositKrw:integer(row.nxdy_excc_amt),
        settlementDepositKrw:integer(row.prvs_rcdl_excc_amt),securitiesKrw:integer(row.evlu_amt_smtl_amt),
        accountValuationKrw:integer(row.tot_evlu_amt)};
      requireValid(next.accountValuationKrw>0&&integer(row.tot_loan_amt)===0&&integer(row.tot_stln_slng_chgs)===0);
      requireValid(!totals||Object.keys(next).every(k=>totals[k]===next[k]));
      totals=next;
    }
    for(const row of output1){
      const symbol=row.pdno,shares=integer(row.hldg_qty),sellableShares=integer(row.ord_psbl_qty,10);
      requireValid(krxSymbol(symbol)&&!symbols.has(symbol)&&sellableShares<=shares&&row.trad_dvsn_name==='현금'&&
        integer(row.loan_amt)===0&&integer(row.stln_slng_chgs)===0&&[undefined,'','00000000'].includes(row.loan_dt));
      symbols.add(symbol);
      const value=BigInt(integer(row.evlu_amt)),closingRefKrw=integer(row.prpr);
      requireValid(value===BigInt(shares)*BigInt(closingRefKrw));
      invested+=value;
      if(!shares)continue; // KIS may retain a fully sold row until settlement.
      requireValid(closingRefKrw>0);
      holdings.push({symbol,shares,sellableShares,closingRefKrw});
    }
  }
  // The summary is account-wide. A valid final page alone cannot establish completeness.
  requireValid(totals&&invested===BigInt(totals.securitiesKrw)&&
    invested+BigInt(totals.settlementDepositKrw)===BigInt(totals.accountValuationKrw));
  return {holdings,totals};
}

async function readOrders(get,account,symbol,date,expectedBuy){
  // KIS VTS covers only KRX here. Leave PDNO empty to include other symbols' open orders.
  const params={...account,INQR_STRT_DT:date,INQR_END_DT:date,SLL_BUY_DVSN_CD:'00',PDNO:'',
    CCLD_DVSN:'00',INQR_DVSN:'00',INQR_DVSN_3:'00',ORD_GNO_BRNO:'',ODNO:'',INQR_DVSN_1:'',EXCG_ID_DVSN_CD:'KRX'};
  const orders={totalCount:0,openCount:0,symbolCount:0,symbolOpenCount:0},seen=new Set(),summaries=[];
  let allQty=0,allFilled=0;
  for await(const {output1,output2} of pages(get,daily,params)){
    requireValid(object(output2));
    const total=integer(output2.tot_ord_qty,10),filled=integer(output2.tot_ccld_qty,10);
    requireValid(filled<=total&&(total>0)===(output1.length>0));
    let pageQty=0,pageFilled=0;
    for(const row of output1){
      const number=integer(row.odno,10),key=integer(row.ord_gno_brno,5)+'/'+number;
      requireValid(number>0&&!seen.has(key)&&row.ord_dt===date&&krxSymbol(row.pdno)&&['01','02'].includes(row.sll_buy_dvsn_cd));
      for(const field of ['excg_id_dvsn_cd','excg_id_dvsn_Cd']){
        if(Object.hasOwn(row,field))requireValid(row[field]==='KRX');
      }
      seen.add(key);
      const qty=integer(row.ord_qty,10),remaining=integer(row.rmn_qty,10),executed=integer(row.tot_ccld_qty,10);
      requireValid(qty>0&&qty===remaining+executed+integer(row.cncl_cfrm_qty,10)+integer(row.rjct_qty,10));
      if(expectedBuy){
        const expected=expectedBuy.find(e=>Number(e.orderNo)===number&&e.branchNo===row.ord_gno_brno);
        requireValid(expected);
        // A completed first leg remains the same cash limit order when the
        // second snapshot is taken. A matching symbol and quantity alone
        // cannot establish ownership of the position.
        const expectedTime=new Date(Date.parse(expected.orderedAt)+9*3600_000).toISOString().slice(11,19).replaceAll(':','');
        requireValid(row.pdno===symbol&&row.sll_buy_dvsn_cd===(expected.side==='buy'?'02':'01')&&number===Number(expected.orderNo)&&
          row.ord_gno_brno===expected.branchNo&&qty===1&&executed===1&&remaining===0&&
          row.ord_tmd===expectedTime&&row.ord_dvsn_cd==='00'&&integer(row.ord_unpr)===expected.limitKrw&&
          integer(row.tot_ccld_amt)===expected.filledAmountKrw&&integer(output2.tot_ccld_amt)===expectedBuy.reduce((sum,x)=>sum+x.filledAmountKrw,0)&&
          (row.orgn_odno===''||integer(row.orgn_odno,10)===0)&&[undefined,'','00000000'].includes(row.loan_dt)&&
          [undefined,'','N'].includes(row.cncl_yn));
      }
      pageQty+=qty;
      pageFilled+=executed;
      orders.totalCount++;
      if(remaining)orders.openCount++;
      if(row.pdno===symbol){
        orders.symbolCount++;
        if(remaining)orders.symbolOpenCount++;
      }
    }
    summaries.push({total,filled,pageQty,pageFilled});
    allQty+=pageQty;
    allFilled+=pageFilled;
  }
  // Reject hidden rows or contradictory totals. Require one consistent convention across all pages.
  requireValid(summaries.every(r=>r.total===r.pageQty&&r.filled===r.pageFilled)||
    summaries.every(r=>r.total===allQty&&r.filled===allFilled));
  return orders;
}

function timeOnDay(day,hms){
  requireValid(typeof hms==='string'&&/^(?:[01]\d|2[0-3])[0-5]\d[0-5]\d$/.test(hms));
  return Date.parse(day+'T'+hms.slice(0,2)+':'+hms.slice(2,4)+':'+hms.slice(4)+'+09:00');
}

async function readQuote(get,symbol,day){
  const params={FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol};
  const {body:{output:p},at}=await get(price,params);
  const lastKrw=integer(p.stck_prpr,10),lowerKrw=integer(p.stck_llam,10),upperKrw=integer(p.stck_mxpr,10);
  const tickKrw=integer(p.aspr_unit,10);
  requireValid(p.stck_shrn_iscd===symbol&&lowerKrw>0&&lowerKrw<upperKrw&&lowerKrw<=lastKrw&&lastKrw<=upperKrw&&
    tickKrw>0&&lastKrw%tickKrw===0&&integer(p.hts_deal_qty_unit_val,10)===1);
  const flags=[p.temp_stop_yn,p.vi_cls_code,p.invt_caful_yn,p.short_over_yn,p.sltr_yn,p.mang_issu_cls_code];
  requireValid(flags.every(v=>v==='Y'||v==='N')&&digits(p.iscd_stat_cls_code,3)&&digits(p.mrkt_warn_cls_code,2));
  const {body:{output1:session,output2:instrument},at:bookAt}=await get(book,params);
  const bookTime=timeOnDay(day,session.aspr_acpt_hour);
  requireValid(instrument.stck_shrn_iscd===symbol&&integer(instrument.stck_prpr,10)===lastKrw&&
    bookTime<=bookAt&&bookAt-bookTime<maxLabelMs&&
    digits(session.new_mkop_cls_code,2)&&session.new_mkop_cls_code.length===2);
  requireValid(['Y','N'].includes(instrument.vi_cls_code));
  const halted=p.temp_stop_yn==='Y'||p.iscd_stat_cls_code==='58';
  const riskFlagged=flags.includes('Y')||instrument.vi_cls_code==='Y'||
    !['55','57'].includes(p.iscd_stat_cls_code)||p.mrkt_warn_cls_code!=='00';

  // inquire-price has no trade timestamp. Verify the date against a separate intraday series.
  // A minute label is not a fill, and the provider can carry the previous minute's volume forward.
  const hour=new Date(bookAt+9*3600_000).toISOString().slice(11,16).replace(':','')+'00';
  const {body,at:minuteReceived}=await get(minute,{...params,FID_INPUT_HOUR_1:hour,FID_PW_DATA_INCU_YN:'N',FID_ETC_CLS_CODE:''});
  const inRange=n=>lowerKrw<=n&&n<=upperKrw;
  // A later reported *current* price can invalidate both the edge and cash checks.
  // The individual minute closes below do not have to equal the current price.
  requireValid(integer(body.output1.stck_prpr,10)===lastKrw&&
    Array.isArray(body.output2)&&body.output2.length>0&&body.output2.length<=30);
  const times=new Set();
  for(const row of body.output2){
    const t=timeOnDay(day,row.stck_cntg_hour);
    requireValid(row.stck_bsop_date===day.replaceAll('-','')&&row.stck_cntg_hour<=hour&&t%60_000===0&&
      !times.has(t)&&inRange(integer(row.stck_prpr,10)));
    times.add(t);
  }
  const latest=Math.max(...times);
  requireValid(latest<=minuteReceived&&minuteReceived-latest<maxLabelMs);
  const quote={symbol,venue:'KRX',businessDay:day,lastKrw,upperKrw,lowerKrw,tickKrw,receivedAt:new Date(at).toISOString(),
    minuteAt:new Date(latest).toISOString(),bookAt:new Date(bookTime).toISOString(),
    regularSession:session.new_mkop_cls_code==='20',halted,riskFlagged};
  return {quote,bookTime};
}

async function readBuyingPower(get,account,quote,limitKrw=quote.lastKrw){
  requireValid(limitKrw>=quote.lowerKrw&&limitKrw<=quote.upperKrw&&limitKrw%quote.tickKrw===0);
  const params={...account,PDNO:quote.symbol,CMA_EVLU_AMT_ICLD_YN:'N',OVRS_ICLD_YN:'N'};
  async function check(division,unit){
    const {body:{output}}=await get(power,{...params,ORD_DVSN:division,ORD_UNPR:unit});
    return {cash:integer(output.nrcvb_buy_amt),shares:integer(output.nrcvb_buy_qty,10)};
  }
  // KIS warns that a limit enquiry alone may omit the security's margin rate.
  const limit=await check('00',String(limitKrw)),market=await check('01','');
  const cashKrw=Math.min(limit.cash,market.cash);
  return {limitKrw,cashKrw,shares:Math.min(limit.shares,market.shares,Number(BigInt(cashKrw)/BigInt(limitKrw)))};
}

export {readBalance as readKisVtsCashBalance,pages as kisVtsPages};

// The order controller keeps this capability in memory for one transaction.
// There is no endpoint option or file-based token cache.
export async function authorizeKisVts(env,fetcher,startMs){
  requireValid(env?.KIS_MODE==='paper'&&env.KIS_ACCOUNT_PRODUCT==='01'&&typeof fetcher==='function'&&Number.isFinite(startMs));
  const {appKey,appSecret}=kisBalanceConfig(env);
  const url=new URL('/oauth2/tokenP',vts);
  const auth=await readKisResponse(await fetcher(url,{redirect:'error',credentials:'omit',cache:'no-store',
    headers:{'content-type':'application/json; charset=utf-8'},method:'POST',signal:AbortSignal.timeout(12_000),
    body:JSON.stringify({grant_type:'client_credentials',appkey:appKey,appsecret:appSecret})}),url);
  validateToken(auth,startMs);
  return {token:auth.access_token,expiresAt:Math.min(startMs+Number(auth.expires_in)*1000,
    Date.parse(auth.access_token_token_expired.replace(' ','T')+'+09:00'))};
}

export async function inquireKisVtsSnapshot(env,spec,options={}){
  let stage='config';
  try{
    // Only the dedicated local opt-in command can supply a network transport.
    const {fetcher,pause=delay,now=()=>new Date()}=options;
    requireValid(typeof fetcher==='function'&&typeof pause==='function'&&typeof now==='function'&&
      object(env)&&['KIS_MODE','KIS_ACCOUNT_NO','KIS_ACCOUNT_PRODUCT','KIS_APP_KEY','KIS_APP_SECRET'].every(k=>Object.hasOwn(env,k))&&
      env.KIS_MODE==='paper'&&env.KIS_ACCOUNT_PRODUCT==='01'&&typeof env.KIS_ACCOUNT_NO==='string'&&
      object(spec)&&Object.hasOwn(spec,'symbol')&&krxSymbol(spec.symbol)&&Object.keys(spec).every(k=>k==='symbol'||k==='limitKrw')&&
      (spec.limitKrw===undefined||Number.isSafeInteger(spec.limitKrw)&&spec.limitKrw>0));
    const {appKey,appSecret,account,product}=kisBalanceConfig(env);
    const {symbol,limitKrw}=spec,acct={CANO:account,ACNT_PRDT_CD:product};
    stage='clock';
    const start=now();
    requireValid(start instanceof Date&&Number.isFinite(+start));
    const startedAt=start.toISOString(),day=seoulDay(start),startMs=+start;
    let previous=startMs;
    function clock(){
      const saved=stage;
      stage='clock';
      const stamp=now();
      requireValid(stamp instanceof Date&&+stamp>=previous&&stamp-startMs<maxMs&&seoulDay(stamp)===day);
      previous=+stamp;
      stage=saved;
      return previous;
    }
    const transport={redirect:'error',credentials:'omit',cache:'no-store'};
    const headers={'content-type':'application/json; charset=utf-8'};
    stage='auth';
    const auth=options.session??await authorizeKisVts(env,fetcher,startMs);
    requireValid(typeof auth.token==='string'&&/^[\x21-\x7e]{1,4096}$/.test(auth.token)&&auth.expiresAt>startMs+maxMs);
    clock();
    async function get(route,params,more=false){
      stage=route.stage;
      await pause(1100);
      const target=new URL(route.path,vts);
      target.search=new URLSearchParams(params);
      const response=await fetcher(target,{...transport,method:'GET',headers:{...headers,appkey:appKey,appsecret:appSecret,
        authorization:'Bearer '+auth.token,custtype:'P',tr_id:route.tr,tr_cont:more?'N':''},
        signal:AbortSignal.timeout(Math.min(12_000,maxMs-(clock()-startMs)))});
      const body=await readKisResponse(response,target),at=clock(),cont=response.headers.get('tr_cont');
      requireValid(body.rt_cd==='0'&&response.headers.get('tr_id')===route.tr&&
        (route.pageSize||[null,'','D','E'].includes(cont)));
      return {body,at,cont};
    }
    const {holdings,totals}=await readBalance(get,acct);
    const orders=await readOrders(get,acct,symbol,day.replaceAll('-',''),options.expectedBuy);
    const {quote,bookTime}=await readQuote(get,symbol,day);
    stage='power';
    const buyingPower=await readBuyingPower(get,acct,quote,limitKrw);
    stage='clock';
    const end=clock();
    requireValid(end-Date.parse(quote.receivedAt)<=maxQuoteMs&&
      end-Date.parse(quote.minuteAt)<maxLabelMs&&end-bookTime<maxLabelMs);
    return {mode:'paper',readOnly:true,submission:false,startedAt,queriedAt:new Date(end).toISOString(),day,
      holdings,totals,orders,quote,buyingPower};
  }catch{
    // Never include a URL, raw provider response, credential, account or order ID.
    throw Object.assign(Error('한국투자증권 모의 '+labels[stage]+' 확인 실패. 설정·권한·시간·응답 형식을 확인하세요.'),
      {code:'KIS_VTS_INVALID',stage});
  }
}
