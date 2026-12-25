// 한국투자증권 시세 조회(지수, 종목 현재가, 일봉). 서버에서만 쓴다.
// 주문·잔고·계좌 주소는 없고, routes에 적은 조회 네 가지 말고는 부를 수 없다.
// 근거: 한국투자증권 공식 예제 github.com/koreainvestment/open-trading-api 의 examples_llm(domestic_stock, kis_auth.py)
import {createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes} from 'node:crypto';
import {validMarketMove,cleanMarketAuxiliary} from '../public/market-live.js';
import {isKrxSession,krxOpenAt} from '../public/krx-sessions.js';

const hosts=Object.freeze({real:'https://openapi.koreainvestment.com:9443',paper:'https://openapivts.koreainvestment.com:29443'});
const quotations='/uapi/domestic-stock/v1/quotations/';
export const routes=Object.freeze({
  index:{path:quotations+'inquire-index-price',tr:'FHPUP02100000'},          // 모의투자 미지원
  price:{path:quotations+'inquire-price',tr:'FHKST01010100'},
  many:{path:quotations+'intstock-multprice',tr:'FHKST11300006'},            // 한 번에 30종목, 실전만 쓴다
  daily:{path:quotations+'inquire-daily-itemchartprice',tr:'FHKST03010100'},
});
export const indexCodes=Object.freeze([['0001','코스피'],['1001','코스닥'],['2001','코스피200']]);
export const maxCodes=30;
const source='한국투자증권';
// 호출 간격. 공지된 한도(실전 초당 18건, 신규 신청 3일은 3건, 모의 1건)보다 느리게 간다.
const gapMs=Object.freeze({real:350,paper:1100});
// 모의투자 키는 한 종목씩, 초당 한 건이라 앞의 몇 종목만 받는다.
const paperCodes=6;
const tokenName='market-desk/kis-quote-token-v1.json';
const minute=60_000;

const ascii=(s,max)=>typeof s==='string'&&s.length>0&&s.length<=max&&/^[\x21-\x7e]+$/.test(s);
export const quoteCode=s=>typeof s==='string'&&/^[0-9A-Z]{6}$/.test(s)&&/\d/.test(s);
const fault=reason=>Object.assign(Error('kis-'+reason),{reason});

export function kisQuoteConfig(env=process.env){
  const appKey=env.KIS_APP_KEY?.trim(),appSecret=env.KIS_APP_SECRET?.trim(),mode=(env.KIS_MODE?.trim()||'real').toLowerCase();
  if(!appKey||!appSecret||!ascii(appKey,256)||!ascii(appSecret,512))return {ready:false,reason:'keys'};
  if(!Object.hasOwn(hosts,mode))return {ready:false,reason:'mode'};
  return {ready:true,mode,appKey,appSecret};
}

export function krxSession(now){
  const [day,time]=new Date(+now+9*3600000).toISOString().split('T'),clock=time.slice(0,5);
  if(!isKrxSession(day))return 'closed';
  return clock<krxOpenAt(day)?'before':clock<'15:30'?'open':'after';
}
// 받은 값을 다시 써도 되는 시간(초). 장이 열리거나 닫히는 때를 넘기지 않고, 마감 직후에는 종가가 정해질 때까지 짧게 둔다.
export function reuseSeconds(now){
  const session=krxSession(now),[day,time]=new Date(+now+9*3600000).toISOString().split('T'),clock=time.slice(0,5);
  if(session==='open'||(session==='after'&&clock<'15:45'))return 20;
  if(session!=='before')return 300;
  return Math.max(1,Math.min(300,Math.floor((Date.parse(day+'T'+krxOpenAt(day)+':00+09:00')-now)/1000)));
}

// --- 응답 읽기 ---------------------------------------------------------------
const number=s=>typeof s==='string'&&/^[+-]?\d+(?:\.\d+)?$/.test(s.trim())?Number(s):NaN;
const count=s=>{const n=number(s);return Number.isInteger(n)&&n>=0?n:null;};
// 부호는 별도 칸(1 상한, 2 상승, 3 보합, 4 하한, 5 하락)으로 온다. 값의 부호와 어긋나면 버린다.
function signed(value,sign){
  const n=number(value);
  if(!Number.isFinite(n))return null;
  const direction={1:1,2:1,3:0,4:-1,5:-1}[sign];
  if(direction===undefined||(n<0&&direction!==-1)||(direction===0&&n!==0))return null;
  return direction===0?0:direction*Math.abs(n);
}
function move(price,change,rate,sign){
  const p=number(price),c=signed(change,sign),r=signed(rate,sign);
  if(!(p>0)||c===null||r===null||!(p-c>0))return null;
  // 현재가·전일 대비·등락률은 서로 맞아야 한다. 하나라도 다른 값이면 화면에 내지 않는다.
  if(!validMarketMove({price:p,change:c,rate:r}))return null;
  return {price:p,change:c,rate:r};
}
const optional=s=>{const n=number(s);return n>0?n:null;};

export function readIndex(row,[code,name]){
  const m=row&&move(row.bstp_nmix_prpr,row.bstp_nmix_prdy_vrss,row.bstp_nmix_prdy_ctrt,row.prdy_vrss_sign);
  return m&&{code,name,...m,up:count(row.ascn_issu_cnt),down:count(row.down_issu_cnt),flat:count(row.stnr_issu_cnt)};
}
export function readPrice(row){
  const m=row&&move(row.stck_prpr,row.prdy_vrss,row.prdy_ctrt,row.prdy_vrss_sign);
  return m&&{...m,prevClose:m.price-m.change,...cleanMarketAuxiliary({open:optional(row.stck_oprc),high:optional(row.stck_hgpr),low:optional(row.stck_lwpr),volume:count(row.acml_vol)})};
}
export function readManyRow(row){
  const m=row&&move(row.inter2_prpr,row.inter2_prdy_vrss,row.prdy_ctrt,row.prdy_vrss_sign);
  return m&&{...m,prevClose:m.price-m.change,...cleanMarketAuxiliary({open:optional(row.inter2_oprc),high:optional(row.inter2_hgpr),low:optional(row.inter2_lwpr),volume:count(row.acml_vol)})};
}
export function readDays(rows){
  const days=new Map(),conflicts=new Set();
  for(const r of Array.isArray(rows)?rows:[]){
    if(!r||!/^\d{8}$/.test(r.stck_bsop_date??''))continue;
    const d=r.stck_bsop_date,day=d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6),t=Date.parse(day+'T00:00:00Z');
    if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==day||!isKrxSession(day)||conflicts.has(d))continue;
    const [open,high,low,close]=[r.stck_oprc,r.stck_hgpr,r.stck_lwpr,r.stck_clpr].map(number),volume=count(r.acml_vol);
    if(!(close>0&&low>0&&high>=Math.max(open,close)&&low<=Math.min(open,close))||volume===null)continue;
    const value={day,open,high,low,close,volume};
    const prior=days.get(d);
    if(prior&&Object.keys(value).some(k=>prior[k]!==value[k])){days.delete(d);conflicts.add(d);continue;}
    days.set(d,value);
  }
  return [...days.keys()].sort().map(k=>days.get(k));
}

// --- 토큰 --------------------------------------------------------------------
// 토큰은 하루 쓰고, 발급할 때마다 주인에게 알림톡이 간다. 그래서 비공개 저장소에 암호화해 두고 모든 서버가 같이 쓴다.
// 암호 열쇠는 앱시크릿에서 만들기 때문에 저장된 파일만으로는 읽을 수 없고, 키를 바꾸면 자동으로 버려진다.
const sealKey=c=>Buffer.from(hkdfSync('sha256',c.appSecret,createHash('sha256').update(c.appKey).digest(),'market-desk-kis-quote-token/'+c.mode,32));
export function sealToken(token,config){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',sealKey(config),iv);
  const body=Buffer.concat([cipher.update(JSON.stringify(token),'utf8'),cipher.final()]);
  return {v:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),body:body.toString('base64')};
}
export function openToken(record,config){
  try{
    if(record?.v!==1)return null;
    const tag=Buffer.from(record.tag,'base64');
    if(tag.length!==16)return null;
    const plain=createDecipheriv('aes-256-gcm',sealKey(config),Buffer.from(record.iv,'base64'),{authTagLength:16});
    plain.setAuthTag(tag);
    const token=JSON.parse(Buffer.concat([plain.update(Buffer.from(record.body,'base64')),plain.final()]).toString('utf8'));
    return ascii(token?.value,4096)&&Number.isFinite(token.expiresAt)?{value:token.value,expiresAt:token.expiresAt}:null;
  }catch{return null;}
}

export function createKisMarket(options={}){
  const {env=()=>process.env,now=()=>Date.now()}=options;
  let active=null;
  const throttle={lastCall:0,line:Promise.resolve()};
  return async function market(query={}){
    const config=kisQuoteConfig(env());
    if(!config.ready){
      active=null;
      return {state:'off',reason:config.reason,source,session:krxSession(now()),fetchedAt:new Date(now()).toISOString()};
    }
    // 구성 변경 시 이전 자격으로 만들어 둔 토큰·조회 값·진행 중 요청을 새 구성에 재사용하지 않습니다.
    // 식별값은 프로세스 안에서만 비교하고 응답, 로그, 저장 파일에 기록하지 않습니다.
    const identity=createHash('sha256').update(JSON.stringify([config.mode,config.appKey,config.appSecret])).digest('hex');
    if(active?.identity!==identity){
      const slot={identity};
      active=slot;
      slot.run=createKisMarketSession({...options,config,now,throttle,isActive:()=>active===slot});
    }
    return active.run(query);
  };
}
function createKisMarketSession({config,fetcher=(...a)=>fetch(...a),store=null,now=()=>Date.now(),
  pause=ms=>new Promise(r=>setTimeout(r,ms)),log=()=>{},throttle,isActive}){
  let token=null,issuing=null,blocked=null,limitedUntil=0;
  const held=new Map(),flying=new Map();
  const usable=(t,bad)=>t&&t.value!==bad&&t.expiresAt>now()+10*minute&&t.expiresAt<=now()+25*60*minute;

  // 한 서버 안에서는 한 줄로 세워 간격을 지킨다.
  function turn(mode,run){
    const next=throttle.line.then(async()=>{
      if(!isActive())throw fault('auth');
      const age=now()-throttle.lastCall;
      const wait=age<0?gapMs[mode]:gapMs[mode]-age; // 기기 시계가 뒤로 조정돼도 최소 간격만 유지합니다.
      if(wait>0)await pause(wait);
      if(!isActive())throw fault('auth');
      throttle.lastCall=now();
      return run();
    });
    throttle.line=next.catch(()=>{});
    return next;
  }
  // 원인을 찾을 수 있게 단계와 증권사 오류 번호만 남긴다. 응답 내용, 키, 토큰, 종목은 적지 않는다.
  const note=(step,code)=>log('kis-market '+step+' '+(/^[A-Z0-9]{3,12}$/.test(code)?code:'UNKNOWN'));
  async function request(config,url,options){
    if(!isActive())throw fault('auth');
    let response,body;
    try{
      response=await fetcher(url,{...options,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
      const text=await response.text();
      if(text.length>1_000_000)throw fault('provider');
      body=JSON.parse(text);
    }catch(error){note('network',error?.name==='TimeoutError'?'TIMEOUT':response?'HTTP'+response.status:'CONNECT');throw fault('provider');}
    if(!isActive())throw fault('auth');
    return {ok:response.ok,body};
  }
  // 발급이 안 되거나 새 토큰도 거절되면 잠시 발급하지 않는다. 발급마다 주인에게 알림톡이 가고 1분에 한 번만 된다.
  const block=(reason,ms=minute)=>{blocked={until:now()+ms,reason};return fault(reason);};
  async function savedToken(config,bad){
    if(!store)return null;
    try{
      const found=await store.read(tokenName,{limit:16384}),t=found&&openToken(found.value,config);
      return {etag:found?.etag??null,token:usable(t,bad)?t:null};
    }catch{return null;}
  }
  async function issue(config,bad){
    const saved=await savedToken(config,bad);
    if(saved?.token)return saved.token;
    if(blocked&&now()<blocked.until)throw fault(blocked.reason);
    // 저장소를 못 읽으면 다른 서버가 받아 둔 토큰이 있는지 모른다. 새로 발급하지 않고 멈춘다.
    if(store&&!saved){note('store','READFAIL');throw block('provider');}
    const {ok,body}=await turn(config.mode,()=>request(config,hosts[config.mode]+'/oauth2/tokenP',{method:'POST',
      headers:{'content-type':'application/json; charset=utf-8'},
      body:JSON.stringify({grant_type:'client_credentials',appkey:config.appKey,appsecret:config.appSecret})})).catch(error=>{throw block(error.reason??'provider');});
    if(!ok||!ascii(body?.access_token,4096)||String(body.token_type).toLowerCase()!=='bearer'){
      // 다른 서버가 방금 발급했으면(1분 제한) 그쪽이 저장한 토큰을 쓴다.
      await pause(1500);
      const again=await savedToken(config,bad);
      if(again?.token)return again.token;
      // 틀린 키로 계속 두드리지 않는다.
      note('token',String(body?.error_code??''));
      throw block(body?.error_code==='EGW00133'?'limit':'auth');
    }
    const life=Number(body.expires_in),made={value:body.access_token,expiresAt:now()+Math.min(life>0?life*1000:0,24*60*minute)};
    if(!usable(made,null))throw block('auth');
    if(!isActive())throw fault('auth');
    if(saved)try{await store.write(tokenName,sealToken(made,config),saved.etag,{limit:16384});}catch{note('store','WRITEFAIL');}
    return made;
  }
  async function bearer(config,bad=null){
    if(usable(token,bad))return token.value;
    issuing??=issue(config,bad).then(t=>token=t).finally(()=>{issuing=null;});
    return (await issuing).value;
  }
  async function ask(config,route,params,retry=true){
    if(now()<limitedUntil)throw fault('limit');
    const value=await bearer(config);
    const url=new URL(routes[route].path,hosts[config.mode]);
    url.search=new URLSearchParams(params);
    const {ok,body}=await turn(config.mode,()=>request(config,url,{method:'GET',headers:{
      'content-type':'application/json; charset=utf-8',authorization:'Bearer '+value,appkey:config.appKey,appsecret:config.appSecret,
      custtype:'P',tr_id:routes[route].tr}}));
    if(ok&&body?.rt_cd==='0')return body;
    const code=String(body?.msg_cd??'');
    if(code==='EGW00201'){limitedUntil=now()+2000;throw fault('limit');}
    // EGW00121 유효하지 않은 토큰, EGW00123 만료된 토큰: 한 번만 새로 받는다.
    if(retry&&(code==='EGW00123'||code==='EGW00121')){if(token?.value===value)token=null;await bearer(config,value);return ask(config,route,params,false);}
    note(route,code);
    // 방금 받은 토큰까지 거절되면 키 쪽 문제다. 10분 동안 새로 발급하지 않는다.
    if(!retry&&(code==='EGW00123'||code==='EGW00121'))throw block('auth',10*minute);
    throw fault(/^EGW001/.test(code)?'auth':'provider');
  }

  // 같은 값을 짧게 다시 쓰고, 동시에 온 같은 요청은 한 번만 부른다.
  // 장이 열리기 전·장중·마감 뒤가 바뀌면 앞서 받은 값은 쓰지 않는다.
  const fresh=(e,ms)=>{const t=now();return t>=e.at&&t-e.at<ms&&krxSession(e.at)===krxSession(t);};
  function reuse(key,ms,run){
    const kept=held.get(key);
    if(kept&&fresh(kept,ms))return Promise.resolve(kept);
    if(flying.has(key))return flying.get(key);
    const work=run().then(value=>{
      const entry={at:now(),value};
      held.delete(key);held.set(key,entry);
      while(held.size>400)held.delete(held.keys().next().value);
      return entry;
    }).finally(()=>flying.delete(key));
    flying.set(key,work);
    return work;
  }
  const keep=()=>reuseSeconds(now())*1000;

  async function indices(config){
    const rows=[],at=[];let reason=null;
    if(config.mode==='paper')throw fault('paper');
    for(const pair of indexCodes){
      try{
        const got=await reuse('index:'+pair[0],keep(),async()=>{
          const row=readIndex((await ask(config,'index',{FID_COND_MRKT_DIV_CODE:'U',FID_INPUT_ISCD:pair[0]})).output,pair);
          if(!row)throw fault('provider');
          return row;
        });
        rows.push(got.value);at.push(got.at);
      }catch(error){
        reason=error.reason??'provider';
        if(reason==='auth'||reason==='limit'||(blocked&&now()<blocked.until))break;
      }
    }
    if(!rows.length)throw fault(reason);
    return {state:reason?'partial':'ok',...(reason?{reason}:{}),at:Math.min(...at),indices:rows};
  }
  async function quotes(config,codes){
    const found={},at=[];let reason=null;
    const kept=c=>{const e=held.get('quote:'+c);return e&&fresh(e,keep())?e:null;};
    const need=codes.filter(c=>!kept(c));
    const put=(c,value)=>{held.delete('quote:'+c);held.set('quote:'+c,{at:now(),value});};
    try{
      if(need.length&&config.mode==='real')await reuse('many:'+need.join(','),1000,async()=>{
        const params={};
        need.forEach((c,i)=>{params['FID_COND_MRKT_DIV_CODE_'+(i+1)]='J';params['FID_INPUT_ISCD_'+(i+1)]=c;});
        const rows=(await ask(config,'many',params)).output;
        if(!Array.isArray(rows))throw fault('provider');
        for(const row of rows)if(need.includes(row?.inter_shrn_iscd)){const q=readManyRow(row);if(q)put(row.inter_shrn_iscd,q);}
        return true;
      });
      else for(const c of need.slice(0,paperCodes)){
        const q=readPrice((await ask(config,'price',{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:c})).output);
        if(q)put(c,q);
      }
    }catch(error){reason=error.reason??'provider';}
    for(const c of codes){const e=kept(c);if(e){found[c]=e.value;at.push(e.at);}}
    if(!at.length&&reason)throw fault(reason);
    const missing=codes.filter(c=>!found[c]);
    return {state:reason?'partial':'ok',...(reason?{reason}:{}),at:at.length?Math.min(...at):now(),quotes:found,missing};
  }
  async function chart(config,code){
    const got=await reuse('chart:'+code,Math.max(minute,keep()),async()=>{
      const day=t=>new Date(t+9*3600000).toISOString().slice(0,10).replaceAll('-',''),asOf=now(),through=day(asOf);
      const body=await ask(config,'daily',{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:code,FID_INPUT_DATE_1:day(asOf-150*24*60*minute),
        FID_INPUT_DATE_2:through,FID_PERIOD_DIV_CODE:'D',FID_ORG_ADJ_PRC:'0'});
      const days=readDays(body.output2).filter(d=>d.day.replaceAll('-','')<=through);
      if(!days.length)throw fault('provider');
      return days;
    });
    return {state:'ok',at:got.at,code,days:got.value};
  }

  return async function market({codes=null,chart:chartCode=null}={}){
    const base={source,session:krxSession(now())};
    const stamp=t=>new Date(t).toISOString();
    try{
      if(!isActive())throw fault('auth');
      const {at,...rest}=chartCode?await chart(config,chartCode):codes?await quotes(config,codes):await indices(config);
      if(!isActive())throw fault('auth');
      // 장 상태는 요청이 온 때가 아니라 값을 받은 때 기준이다.
      return {...rest,...base,session:krxSession(at),fetchedAt:stamp(at)};
    }catch(error){return {state:'error',reason:error.reason??'provider',...base,fetchedAt:stamp(now())};}
  };
}
