// Exactly one KIS quotation GET. No token issuance, broker account, trading route,
// provider selection, model client, or operational scanner integration.
import {inspectKisMinuteCapture} from './krx-kis-capture.js';

const base='https://openapi.koreainvestment.com:9443';
const path='/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice';
const trId='FHKST03010230',minute=60_000,dayMs=86_400_000;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const shape=(x,fields)=>object(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const dayOk=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&
  new Date(Date.parse(s+'T00:00:00Z')).toISOString().slice(0,10)===s;
const iso=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&
  Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const symbolOk=s=>typeof s==='string'&&/^[0-9A-Z]{6}$/.test(s)&&/\d/.test(s);
const seoulDay=t=>new Date(t+9*3600000).toISOString().slice(0,10);
const ascii=(s,max)=>typeof s==='string'&&s.length>=1&&s.length<=max&&/^[\x21-\x7e]+$/.test(s);
const clockOk=n=>n instanceof Date&&Number.isFinite(+n);
const requireClock=now=>{if(!clockOk(now))throw Error('유효한 현재 시각이 필요합니다.');return +now;};

export function planKisQuoteCapture({symbol,day,fromLabel},{now=new Date()}={}){
  const instant=requireClock(now);
  if(!symbolOk(symbol)||!dayOk(day)||typeof fromLabel!=='string'||!/^(?:0[9]|1[0-5]):(?:00|30)$/.test(fromLabel)||fromLabel>'15:00')
    throw Error('국내종목 코드, 한국 날짜, 09:00~15:00 사이의 30분 단위 시작표시가 필요합니다.');
  const start=Date.parse(day+'T'+fromLabel+':00+09:00');
  if(start+30*minute>instant||instant-start>366*dayMs)throw Error('종료한 구간 중 최근 366일 이내만 요청할 수 있습니다.');
  const through=new Date(start+29*minute+9*3600000).toISOString().slice(11,16);
  const request={FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol,FID_INPUT_DATE_1:day.replaceAll('-',''),
    FID_INPUT_HOUR_1:through.replace(':','')+'00',FID_PW_DATA_INCU_YN:'N',FID_FAKE_TICK_INCU_YN:''};
  return {symbol,day,fromLabel,throughLabel:through,trId,request};
}

export function canCaptureKisQuote(grant,plan,now=new Date()){
  if(!clockOk(now))return false;
  const today=seoulDay(+now);
  return shape(grant,['version','provider','scope','authorizationRef','validFrom','validThrough','symbols','externalModel','orders'])&&
    grant.version===1&&grant.provider==='kis-openapi'&&grant.scope==='domestic-minute-local-paper-analysis'&&
    grant.externalModel===false&&grant.orders===false&&dayOk(grant.validFrom)&&dayOk(grant.validThrough)&&
    grant.validFrom<=today&&today<=grant.validThrough&&
    // Conservative default: historical date AND today's retrieval fall inside the recorded grant.
    grant.validFrom<=plan.day&&plan.day<=grant.validThrough&&typeof grant.authorizationRef==='string'&&
    grant.authorizationRef.length>=3&&grant.authorizationRef.length<=160&&grant.authorizationRef.trim()===grant.authorizationRef&&
    !/[\u0000-\u001f\u007f]/.test(grant.authorizationRef)&&
    Array.isArray(grant.symbols)&&grant.symbols.length>=1&&grant.symbols.length<=20&&grant.symbols.every(symbolOk)&&
    new Set(grant.symbols).size===grant.symbols.length&&grant.symbols.includes(plan.symbol);
}

// A grant's reference alone is not stable: the same record can be narrowed,
// extended or changed in place. Symbol order does not affect its scope.
export function sameKisQuoteGrant(a,b){
  return a!=null&&b!=null&&['version','provider','scope','authorizationRef','validFrom','validThrough','externalModel','orders']
    .every(key=>a[key]===b[key])&&Array.isArray(a.symbols)&&Array.isArray(b.symbols)&&a.symbols.length===b.symbols.length&&
    new Set(a.symbols).size===a.symbols.length&&new Set(b.symbols).size===b.symbols.length&&
    b.symbols.every(symbol=>a.symbols.includes(symbol));
}

export function usableKisQuoteCredential(x,now){
  return clockOk(now)&&shape(x,['version','provider','appKey','appSecret','accessToken','expiresAt'])&&x.version===1&&x.provider==='kis-openapi'&&
    ascii(x.appKey,256)&&ascii(x.appSecret,512)&&ascii(x.accessToken,4096)&&iso(x.expiresAt)&&Date.parse(x.expiresAt)>+now+30_000&&Date.parse(x.expiresAt)<=+now+dayMs;
}
const transportError=()=>Error('KIS 시세 조회에 실패했습니다. 권한·토큰 만료·상품 지원·공급자 제한을 로컬에서 확인하세요. 자동 재시도하지 않습니다.');
async function boundedJson(response){
  if(!response.ok||response.redirected||!response.body?.getReader||
      !/^application\/json(?:\s*;|$)/i.test(response.headers?.get('content-type')??''))throw transportError();
  const limit=512*1024,length=response.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))throw transportError();
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
    for(;;){
      const {value,done}=await reader.read();if(done)break;
      size+=value.byteLength;
      if(size>limit){await reader.cancel().catch(()=>{});throw transportError();}
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  }finally{reader.releaseLock();}
}

export async function fetchKisQuoteCapture(spec,{grant,credentials,fetcher=globalThis.fetch,now=()=>new Date(),beforeDispatch}={}){
  const start=now(),plan=planKisQuoteCapture(spec,{now:start});
  if(!canCaptureKisQuote(grant,plan,start))throw Error('이 종목·기간·로컬 용도의 실제 시세 이용 허가 기록이 필요합니다.');
  if(!usableKisQuoteCredential(credentials,start))throw Error('별도 시세 자격 파일의 기존 토큰·만료 시각을 확인하세요. 새 토큰을 발급하지 않습니다.');
  const url=new URL(path,base);
  url.search=new URLSearchParams(plan.request);
  const request={method:'GET',redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12_000),
    headers:{authorization:'Bearer '+credentials.accessToken,appkey:credentials.appKey,appsecret:credentials.appSecret,
      custtype:'P',tr_id:trId,'content-type':'application/json; charset=utf-8'}};
  // The store's sync hook checks the current local grant and reserves this
  // dispatch timestamp. Never yield between the reservation and calling transport.
  if(beforeDispatch!==undefined&&beforeDispatch(plan,start)!==undefined)throw Error('동기 시세 조회 확인이 필요합니다.');
  let body,finish;
  try{
    const response=await fetcher(url,request);
    body=await boundedJson(response);
    finish=now();
    if(!clockOk(finish)||+finish<+start||!canCaptureKisQuote(grant,plan,finish))throw transportError();
    if(!object(body)||body.rt_cd!=='0'||!Array.isArray(body.output2)||body.output2.length>120)throw transportError();
  }catch{throw transportError();}
  const keys=['stck_bsop_date','stck_cntg_hour','stck_oprc','stck_hgpr','stck_lwpr','stck_prpr','cntg_vol'];
  // The endpoint can return earlier bars or unrelated headers/metadata. Keep only requested minute rows;
  // do not store the raw response, provider diagnostics, previous-close snapshot, authentication or account data.
  const selected=[];
  for(const r of body.output2){
    if(!object(r)||r.stck_bsop_date!==plan.request.FID_INPUT_DATE_1||
        typeof r.stck_cntg_hour!=='string'||!/^(?:[01]\d|2[0-3])[0-5]\d00$/.test(r.stck_cntg_hour)||
        r.stck_cntg_hour>plan.request.FID_INPUT_HOUR_1)throw transportError();
    if(r.stck_cntg_hour<plan.fromLabel.replace(':','')+'00')continue;
    selected.push(Object.fromEntries(keys.map(k=>[k,r[k]])));
  }
  const capture={version:1,kind:'kis-minute-capture',source:'operator-export',symbol:plan.symbol,day:plan.day,fromLabel:plan.fromLabel,
    pages:[{trId,request:plan.request,receivedAt:finish.toISOString(),response:{rt_cd:'0',output2:selected}}]};
  const inspection=inspectKisMinuteCapture(capture,{now:finish});
  return {capture,inspection};
}
