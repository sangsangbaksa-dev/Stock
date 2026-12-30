// The order adapter has no configurable host, order type, raw request or fallback.
// Its caller owns the durable reservation and the policy for each individual request.
import {setTimeout as delay} from 'node:timers/promises';
import {krxSymbol} from '../public/krx-result.js';
import {kisBalanceConfig} from './krx-broker.js';
import {readKisResponse} from './krx-kis-input.js';
import {kisPreviewLimits,shareTick} from './krx-kis-plan.js';
import {kisVtsPages,readKisVtsCashBalance} from './krx-kis-vts.js';
import {seoulDay} from './krx-universe.js';

const base='https://openapivts.koreainvestment.com:29443/uapi/domestic-stock/v1/trading/';
const daily={pageSize:15};
const routes={
  buy:['submit','order-cash','VTTC0012U'],sell:['submit','order-cash','VTTC0011U'],
  cancel:['cancel','order-rvsecncl','VTTC0013U'],inquire:['inquire','inquire-daily-ccld','VTTC0081R'],
  balance:['balance','inquire-balance','VTTC8434R']
};
const failure=stage=>Object.assign(Error('모의 주문 처리 상태를 확인할 수 없습니다.'),{code:'KIS_VTS_ORDER_UNVERIFIED',stage});
function check(ok){if(!ok)throw Error();}
const integer=(n,max=19)=>{
  check(typeof n==='string'&&n.length<=max&&/^\d+$/.test(n)&&Number.isSafeInteger(Number(n)));
  return Number(n);
};
const positive=n=>Number.isSafeInteger(n)&&n>0;
function timestamp(s){
  const t=Date.parse(s);
  check(typeof s==='string'&&Number.isFinite(t)&&new Date(t).toISOString()===s);
  return t;
}
function timeOn(day,hms){
  check(typeof hms==='string'&&/^(?:[01]\d|2[0-3])[0-5]\d[0-5]\d$/.test(hms));
  return Date.parse(day+'T'+hms.slice(0,2)+':'+hms.slice(2,4)+':'+hms.slice(4)+'+09:00');
}
function orderNo(raw){
  check(integer(raw,10)>0);
  return raw.padStart(10,'0');
}
function branchNo(raw){
  check(integer(raw,5)>0&&raw.length===5);
  return raw;
}
function project({checkedAt,symbol,side,shares,limitKrw,initialShares}){
  timestamp(checkedAt);
  check(krxSymbol(symbol)&&['buy','sell'].includes(side)&&positive(shares)&&shares<=kisPreviewLimits.maxShares&&
    positive(limitKrw)&&limitKrw%shareTick(limitKrw)===0&&shares*limitKrw<=kisPreviewLimits.maxOrderKrw&&
    Number.isSafeInteger(initialShares)&&initialShares>=0&&
    (side==='sell'?initialShares>=shares:Number.isSafeInteger(initialShares+shares)));
  return {checkedAt,symbol,side,shares,limitKrw,initialShares};
}
function reference({orderNo:no,branchNo:branch,orderedAt},intent,now){
  const at=timestamp(orderedAt);
  check(at%1000===0&&at>=Math.floor(timestamp(intent.checkedAt)/1000)*1000&&at<=now&&now-at<90*86400000&&
    seoulDay(new Date(at))===seoulDay(new Date(intent.checkedAt)));
  return {branchNo:branchNo(branch),orderNo:orderNo(no),orderedAt};
}
function acknowledgement({body:{output},sent,received}){
  // The cancellation specification uses lowercase names, its example uses uppercase.
  // Accept a consistent set of either, never ambiguous aliases.
  const keys=['KRX_FWDG_ORD_ORGNO','ODNO','ORD_TMD'];
  const names=Object.keys(output);
  check(keys.every(k=>names.filter(x=>x.toUpperCase()===k).length===1));
  const [branch,no,hms]=(Object.hasOwn(output,keys[0])?keys:keys.map(k=>k.toLowerCase())).map(k=>output[k]);
  const at=timeOn(seoulDay(new Date(sent)),hms);
  check(at>=Math.floor(sent/1000)*1000&&at<=received);
  return {branchNo:branchNo(branch),orderNo:orderNo(no),orderedAt:new Date(at).toISOString()};
}

function matchRow(row,intent,ref,day,qty,filledShares,filledAmountKrw){
  const remainingShares=integer(row.rmn_qty,10),cancelledShares=integer(row.cncl_cfrm_qty,10),
    rejectedShares=integer(row.rjct_qty,10),buy=intent.side==='buy';
  check(row.pdno===intent.symbol&&row.sll_buy_dvsn_cd===(buy?'02':'01')&&row.ord_dvsn_cd==='00'&&
    (row.orgn_odno===''||integer(row.orgn_odno,10)===0)&&[undefined,'','00000000'].includes(row.loan_dt)&&
    timeOn(day,row.ord_tmd)===timestamp(ref.orderedAt)&&qty===intent.shares&&integer(row.ord_unpr)===intent.limitKrw&&
    qty===filledShares+cancelledShares+remainingShares+rejectedShares);
  for(const key of ['excg_id_dvsn_cd','excg_id_dvsn_Cd'])if(Object.hasOwn(row,key))check(row[key]==='KRX');
  check([undefined,'','N','Y'].includes(row.cncl_yn)&&(row.cncl_yn!=='Y'||cancelledShares>0));
  const atLimit=filledShares*intent.limitKrw;
  check(filledShares?filledAmountKrw>=filledShares&&(buy?filledAmountKrw<=atLimit:filledAmountKrw>=atLimit):filledAmountKrw===0);
  return {filledShares,cancelledShares,rejectedShares,remainingShares,filledAmountKrw};
}
async function readOrder(get,account,intent,ref,clock){
  const day=seoulDay(new Date(ref.orderedAt)),date=day.replaceAll('-','');
  const query={...account,INQR_STRT_DT:date,INQR_END_DT:date,SLL_BUY_DVSN_CD:intent.side==='buy'?'02':'01',
    PDNO:intent.symbol,ORD_GNO_BRNO:ref.branchNo,ODNO:ref.orderNo,CCLD_DVSN:'00',INQR_DVSN:'00',
    INQR_DVSN_1:'',INQR_DVSN_3:'01',EXCG_ID_DVSN_CD:'KRX'};
  const pages=[],seen=new Set(),total=[0,0,0];
  let match,observedAt;
  for await(const {output1,output2} of kisVtsPages(get,daily,query)){
    const summary=[integer(output2.tot_ord_qty,10),integer(output2.tot_ccld_qty,10),integer(output2.tot_ccld_amt)];
    const part=[0,0,0];
    for(const row of output1){
      const no=orderNo(row.odno),branch=branchNo(row.ord_gno_brno),key=branch+'|'+no;
      check(!seen.has(key)&&row.ord_dt===date);
      seen.add(key);
      const qty=integer(row.ord_qty,10),filled=integer(row.tot_ccld_qty,10),amount=integer(row.tot_ccld_amt);
      check(qty>=filled);
      part[0]+=qty;part[1]+=filled;part[2]+=amount;
      if(no===ref.orderNo){
        check(!match&&branch===ref.branchNo);
        match=matchRow(row,intent,ref,day,qty,filled,amount);
        // Later pages may be slow. Their arrival must not refresh the target row.
        observedAt=clock();
      }
    }
    for(let i=0;i<3;i++)total[i]+=part[i];
    check(total.every(Number.isSafeInteger));
    pages.push({summary,part});
  }
  // Some inquiries repeat the same aggregate on consecutive pages.
  const agrees=(a,b)=>a.every((v,i)=>v===b[i]);
  check(match&&(pages.every(p=>agrees(p.summary,p.part))||pages.every(p=>agrees(p.summary,total))));
  return {match,observedAt};
}

export function createVtsOrderClient({env,token,fetcher,now=()=>new Date(),pause=delay,beforeRequest}={}){
  let config;
  try{
    check(typeof token==='string'&&/^[\x21-\x7e]{1,4096}$/.test(token)&&typeof fetcher==='function'&&
      typeof pause==='function'&&typeof now==='function'&&typeof beforeRequest==='function'&&
      ['KIS_MODE','KIS_ACCOUNT_PRODUCT','KIS_ACCOUNT_NO','KIS_APP_KEY','KIS_APP_SECRET'].every(k=>Object.hasOwn(env,k))&&
      env.KIS_MODE==='paper'&&env.KIS_ACCOUNT_PRODUCT==='01');
    config=kisBalanceConfig(env);
    check(config.mode==='paper'&&config.product==='01');
  }catch{throw failure('config');}
  const account={CANO:config.account,ACNT_PRDT_CD:config.product};
  let busy=false,previous=-Infinity,latest;
  const submits=new Set(),cancels=new Set();
  function clock(){
    const t=now();
    check(t instanceof Date&&Number.isFinite(+t)&&+t>=previous);
    return previous=+t;
  }
  async function exclusive(stage,run){
    if(busy)throw failure(stage);
    busy=true;
    try{return await run();}catch{throw failure(stage);}finally{busy=false;}
  }
  async function request(route,data,more=false,guard){
    const [kind,path,tr]=routes[route],write=kind==='submit'||kind==='cancel';
    const url=new URL(base+path),headers={'content-type':'application/json; charset=utf-8',
      appkey:config.appKey,appsecret:config.appSecret,authorization:'Bearer '+token,custtype:'P',tr_id:tr,tr_cont:more?'N':''};
    const opts={method:write?'POST':'GET',headers,redirect:'error',cache:'no-store',credentials:'omit'};
    if(write)opts.body=JSON.stringify(data);
    else url.search=new URLSearchParams(data);
    await pause(1100);
    check(await beforeRequest(kind)!==false);
    const sent=clock();
    guard?.(sent);
    const controller=new AbortController();
    let timer;
    try{
      const timeout=new Promise((_,reject)=>{
        timer=setTimeout(()=>{controller.abort();reject(Error());},12000);
      });
      const exchange=async()=>{
        const response=await fetcher(url,{...opts,signal:controller.signal});
        const body=await readKisResponse(response,url);
        const received=clock(),cont=response.headers.get('tr_cont');
        check(body.rt_cd==='0'&&response.headers.get('tr_id')===tr&&received-sent<12000&&
          seoulDay(new Date(received))===seoulDay(new Date(sent))&&(!write||[null,'','D','E'].includes(cont)));
        return {body,cont,sent,received};
      };
      return await Promise.race([exchange(),timeout]);
    }finally{clearTimeout(timer);}
  }
  const get=kind=>(_,params,more)=>request(kind,params,more);
  return Object.freeze({
    submit:input=>exclusive('submit',async()=>{
      latest=undefined;
      const intent=project(input),{symbol,side,shares,limitKrw,checkedAt}=intent;
      const key=checkedAt+'|'+symbol+'|'+side;
      check(!submits.has(key));
      const body={...account,PDNO:symbol,ORD_DVSN:'00',ORD_QTY:String(shares),ORD_UNPR:String(limitKrw),
        EXCG_ID_DVSN_CD:'KRX',SLL_TYPE:side==='sell'?'01':'',CNDT_PRIC:''};
      return acknowledgement(await request(side,body,false,at=>{
        check(at>=timestamp(checkedAt)&&at-timestamp(checkedAt)<1800000&&
          seoulDay(new Date(at))===seoulDay(new Date(checkedAt)));
        submits.add(key);
      }));
    }),
    inquire:(input,id)=>exclusive('inquire',async()=>{
      latest=undefined;
      const intent=project(input),ref=reference(id,intent,clock());
      const {match:result,observedAt}=await readOrder(get('inquire'),account,intent,ref,clock);
      if(result.remainingShares&&!result.cancelledShares&&!result.rejectedShares){
        // Leave room for the next request interval before the caller reserves a cancel.
        check(clock()-observedAt<12000);
        latest={key:JSON.stringify([intent,ref]),remaining:result.remainingShares,at:observedAt};
      }
      return result;
    }),
    cancel:(input,id,remainingShares)=>exclusive('cancel',async()=>{
      const intent=project(input),ref=reference(id,intent,clock());
      const key=ref.orderedAt+'|'+ref.branchNo+'|'+ref.orderNo;
      check(!cancels.has(key)&&latest?.key===JSON.stringify([intent,ref])&&latest.remaining===remainingShares);
      const body={...account,KRX_FWDG_ORD_ORGNO:ref.branchNo,ORGN_ODNO:ref.orderNo,ORD_DVSN:'00',RVSE_CNCL_DVSN_CD:'02',
        ORD_QTY:String(remainingShares),ORD_UNPR:String(intent.limitKrw),QTY_ALL_ORD_YN:'Y',EXCG_ID_DVSN_CD:'KRX'};
      const response=await request('cancel',body,false,at=>{
        check(at-latest.at<=15000&&seoulDay(new Date(at))===seoulDay(new Date(ref.orderedAt)));
        latest=undefined;
        cancels.add(key);
      });
      const ack=acknowledgement(response);
      check(ack.orderNo!==ref.orderNo);
      return ack;
    }),
    balance:symbol=>exclusive('balance',async()=>{
      check(krxSymbol(symbol));
      const {holdings}=await readKisVtsCashBalance(get('balance'),account);
      const row=holdings.find(r=>r.symbol===symbol);
      return {shares:row?.shares??0,sellableShares:row?.sellableShares??0};
    })
  });
}
