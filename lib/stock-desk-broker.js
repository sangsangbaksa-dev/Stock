import {requireDesk as check} from './stock-live-desk.js';
import {readKisResponse} from './krx-kis-input.js';
import {setTimeout as wait} from 'node:timers/promises';
const base='https://openapi.koreainvestment.com:9443';
const trading='/uapi/domestic-stock/v1/trading/';
const quotePath='/uapi/domestic-stock/v1/quotations/inquire-price';
const minutePath='/uapi/domestic-stock/v1/quotations/inquire-time-itemchartprice';
const routes=new Map([
  [minutePath,['FHKST03010200']],
  [quotePath,['FHKST01010100']],
  [trading+'inquire-psbl-order',['TTTC8908R']],
  [trading+'inquire-psbl-sell',['TTTC8408R']],
  [trading+'inquire-daily-ccld',['TTTC0081R']],
  [trading+'order-cash',['TTTC0012U','TTTC0011U']]
]);
export function localBroker(config,fetcher=fetch){
  const {appKey:appkey,appSecret:appsecret,account:cano,product}=config;
  check(config.mode==='real'&&product==='01');
  let token,until=0;
  async function call(url,opts){
    try{
      const res=await fetcher(url,{...opts,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(6000)});
      return {headers:res.headers,data:await readKisResponse(res,new URL(url))};
    }catch{throw Error('blocked');}
  }
  async function authorize(){
    if(token&&Date.now()<until)return;
    const {data:auth}=await call(base+'/oauth2/tokenP',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({grant_type:'client_credentials',appkey,appsecret})});
    check(!Object.hasOwn(auth,'error')&&!Object.hasOwn(auth,'error_code')&&[undefined,'0'].includes(auth.rt_cd)&&
      (auth.token_type===undefined||auth.token_type?.toLowerCase()==='bearer')&&
      typeof auth.access_token==='string'&&/^[\x21-\x7e]{1,4096}$/.test(auth.access_token));
    token=auth.access_token;until=Date.now()+3600000;
  }
  async function request({method,path,tr,params}){
    const url=new URL(base+path),post=path===trading+'order-cash';
    check(method===(post?'POST':'GET')&&url.origin===base&&routes.get(path)?.includes(tr)&&
      (path===quotePath||path===minutePath||(params.CANO===cano&&params.ACNT_PRDT_CD===product)));
    if(post)check(token&&Date.now()<until&&params.EXCG_ID_DVSN_CD==='KRX'&&params.ORD_DVSN==='00'&&
      params.SLL_TYPE===(tr==='TTTC0012U'?'':'01')&&params.CNDT_PRIC==='');
    else{await authorize();await wait(180);}
    if(!post)url.search=new URLSearchParams(params);
    const {headers,data}=await call(url,{method,headers:{'content-type':'application/json; charset=utf-8',
      appkey,appsecret,authorization:'Bearer '+token,tr_id:tr,tr_cont:'',custtype:'P'},...(post?{body:JSON.stringify(params)}:{})});
    check(headers.get('tr_id')===tr&&data.rt_cd==='0');
    return {...data,tr_cont:headers.get('tr_cont')?.trim()??''};
  }
  async function quote(symbol){
    const {output:p}=await request({method:'GET',path:quotePath,tr:'FHKST01010100',
      params:{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol}});
    check(p.stck_shrn_iscd===symbol&&p.temp_stop_yn==='N'&&p.vi_cls_code==='N'&&
      typeof p.stck_prpr==='string'&&/^\d{1,10}$/.test(p.stck_prpr)&&+p.stck_prpr>0&&p.bstp_kor_isnm?.trim());
    return {price:+p.stck_prpr,sector:p.bstp_kor_isnm.trim()};
  }
  async function freshQuote(symbol){
    const q=await quote(symbol);
    const stamp=new Date(Date.now()+32400000).toISOString();
    const result=await request({method:'GET',path:minutePath,tr:'FHKST03010200',params:{
      FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol,FID_INPUT_HOUR_1:stamp.slice(11,19).replaceAll(':',''),
      FID_PW_DATA_INCU_YN:'N',FID_ETC_CLS_CODE:''}});
    const minute=result.output2?.[0],t=minute?.stck_cntg_hour;
    check(minute?.stck_bsop_date===stamp.slice(0,10).replaceAll('-','')&&/^\d{6}$/.test(t));
    const age=Date.now()-Date.parse(stamp.slice(0,10)+'T'+t.slice(0,2)+':'+t.slice(2,4)+':'+t.slice(4)+'+09:00');
    check(age>=0&&age<120000);
    return q;
  }
  return {request,account:{cano,product},quote,freshQuote};
}
