// 한국투자증권 실전 REST·실시간 클라이언트.
// 경로·TR ID·요청 필드 확인 근거: github.com/koreainvestment/open-trading-api
// (examples_llm/kis_auth.py, examples_llm/domestic_stock/*, legacy/websocket/python).
// '미확인'이라고 적은 곳은 공식 자료로 확인하지 못했고 실서버로 시험한 적도 없다.
//
// 신규 현금 주문과 확인된 원주문 잔량 취소만 가능하다. 정정·POST 재시도 금지.
// 오류 메시지에는 고정 문구와 증권사 오류 코드만 넣는다(키·토큰·계좌번호 금지).
// 등락률·손익률(changeRate, pnlRate)은 KIS 값 그대로 % 단위다.
import {CANCEL_AFTER_MS, LIMITS} from './risk.js';
import {isCalendarDay} from './trading-day.js';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,rename,mkdir,rm} from 'node:fs/promises';
import {dirname} from 'node:path';
import {parseKisJson} from '../../lib/krx-kis-input.js';
import {seoulDay} from '../../lib/krx-universe.js';

const restBase='https://openapi.koreainvestment.com:9443';
// 공식 주소가 암호화되지 않은 ws:// 이다. 여기로는 접속키만 보내고 앱키·시크릿은 보내지 않는다.
export const streamUrl='ws://ops.koreainvestment.com:21000/tryitout';
const trading='/uapi/domestic-stock/v1/trading/';
const quotations='/uapi/domestic-stock/v1/quotations/';
export const paths=Object.freeze({
  quote:quotations+'inquire-price',
  minutes:quotations+'inquire-time-dailychartprice',
  headlines:quotations+'news-title',
  investors:quotations+'inquire-investor',
  daily:quotations+'inquire-daily-itemchartprice',
  holiday:quotations+'chk-holiday',
  derivativeQuote:'/uapi/domestic-futureoption/v1/quotations/inquire-price',
  balance:trading+'inquire-balance',
  buyable:trading+'inquire-psbl-order',
  sellable:trading+'inquire-psbl-sell',
  ccld:trading+'inquire-daily-ccld',
  profit:trading+'inquire-period-trade-profit',
  cancellable:trading+'inquire-psbl-rvsecncl',
  cancel:trading+'order-rvsecncl',
  order:trading+'order-cash'
});
const routes=new Map([
  [paths.quote,['FHKST01010100']],
  [paths.minutes,['FHKST03010230']],
  [paths.headlines,['FHKST01011800']],
  [paths.investors,['FHKST01010900']],
  [paths.daily,['FHKST03010100']],
  [paths.holiday,['CTCA0903R']],
  [paths.derivativeQuote,['FHMIF10000000']],
  [paths.balance,['TTTC8434R']],
  [paths.buyable,['TTTC8908R']],
  [paths.sellable,['TTTC8408R']],
  [paths.ccld,['TTTC0081R']],
  [paths.profit,['TTTC8715R']],
  [paths.order,['TTTC0012U','TTTC0011U']] // 매수, 매도
]);
const cancelPermit=Symbol('remaining only');
// 주문 응답 헤더의 거래 ID가 요청과 달라도 접수증이 온전하면 접수로 본다. 다른 종류의 주문 ID면 계속 불명으로 둔다.
const orderKinds={TTTC0011U:'sell',TTTC0801U:'sell',TTTC0012U:'buy',TTTC0802U:'buy',TTTC0013U:'cancel',TTTC0803U:'cancel'};
function receiptOk(status,data,tr,trId){
  if(status!==200||data.rt_cd!=='0'||orderKinds[trId]&&orderKinds[trId]!==orderKinds[tr])return false;
  const list=Array.isArray(data.output)?data.output:[data.output];
  if(list.length!==1||!list[0]||typeof list[0]!=='object')return false;
  const ids=Object.keys(list[0]).filter(k=>k.toUpperCase()==='ODNO');
  return ids.length===1&&/^\d{1,10}$/.test(list[0][ids[0]])&&Number(list[0][ids[0]])>0;
}
routes.set(paths.cancellable,['TTTC0084R']);
routes.set(paths.cancel,['TTTC0013U']);
const accountPaths=new Set([paths.cancel,paths.cancellable,paths.balance,paths.buyable,paths.sellable,paths.ccld,paths.profit,paths.order]);
const urgentPaths=new Set([paths.cancel,paths.cancellable,paths.order,paths.buyable,paths.sellable]);
const orderKeys=['ACNT_PRDT_CD','CANO','CNDT_PRIC','EXCG_ID_DVSN_CD','ORD_DVSN','ORD_QTY','ORD_UNPR','PDNO','SLL_TYPE'];
const symbolPattern=/^[0-9A-Z]{6}$/;
const tokenGapMs=61000;   // 토큰 발급 1분 1회 제한(EGW00133). 수치는 공식 문서로 미확인, 보수적으로 지킨다.
const maxSymbols=40;      // 공식 샘플의 세션당 등록 한도
const day=86400000;

export function kisError(code,message,extra={}){
  return Object.assign(Error(message),{code},extra);
}
// 증권사 메시지에서 영숫자 덩어리(계좌번호·키·토큰 가능성)를 지운다.
export function cleanMessage(text){
  if(typeof text!=='string')return '';
  return text.replace(/[A-Za-z0-9+/=_.~-]{6,}/g,'***').replace(/[\x00-\x1f<>]/g,' ').trim().slice(0,100);
}
const codeOf=v=>typeof v==='string'&&/^[A-Z]{2,8}\d{3,6}$/.test(v)?v:undefined;

function invalid(field){return kisError('KIS_INVALID','한국투자증권 응답을 확인할 수 없습니다 ('+field+').');}
function need(ok,field){if(!ok)throw invalid(field);}
function num(value,field){
  need(typeof value==='string'&&/^\s*-?\d+(\.\d+)?\s*$/.test(value),field);
  const n=Number(value);
  need(Math.abs(n)<=Number.MAX_SAFE_INTEGER,field);
  return n;
}
const money=(value,field)=>{const n=Math.trunc(num(value,field));return n===0?0:n;};
function count(value,field){
  const n=num(value,field);
  // 정수로 반올림돼 보이는 아주 작은 소수부도 원문에서 확인한다.
  need(Number.isSafeInteger(n)&&n>=0&&/^\s*\d+(?:\.0+)?\s*$/.test(value),field);
  return n;
}
const optional=(value,fn)=>value===undefined||value===null||value===''?null:fn(value);
const text=value=>typeof value==='string'?value.trim():'';
const compact=d=>d.replaceAll('-','');
const dashed=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8);
const clockTime=t=>typeof t==='string'&&/^(?:[01]\d|2[0-3])[0-5]\d[0-5]\d$/.test(t)?t.slice(0,2)+':'+t.slice(2,4)+':'+t.slice(4):'';
function checkDay(value){
  if(!isCalendarDay(value))throw kisError('KIS_INPUT','날짜 형식이 잘못되었습니다.');
  return value;
}
const shift=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*day).toISOString().slice(0,10);
function checkSymbol(symbol){
  if(typeof symbol!=='string'||!symbolPattern.test(symbol))throw kisError('KIS_INPUT','종목코드가 잘못되었습니다.');
}
// 전일 대비 부호: 1 상한, 2 상승, 3 보합, 4 하한, 5 하락
export function signed(value,sign){
  if(sign==='4'||sign==='5')return -Math.abs(value)||0;
  if(sign==='1'||sign==='2')return Math.abs(value);
  return value;
}

async function readBody(response,url){
  const max=2*1024*1024;
  const fail=()=>{throw Error('response');};
  if(response.redirected||response.url&&response.url!==url.href||
      !/^application\/json(\s*;|$)/i.test(response.headers.get('content-type')??'')){
    await response.body?.cancel().catch(()=>{});
    fail();
  }
  const chunks=[];
  let size=0;
  for await(const bytes of response.body){
    size+=bytes.byteLength;
    if(size>max)fail();
    chunks.push(bytes);
  }
  const data=parseKisJson(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  if(!data||typeof data!=='object'||Array.isArray(data))fail();
  return data;
}

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// 같은 앱 키로 저장된 유효한 접근 토큰만 참조한다. 조회용 작업은 발급·저장하지 않는다.
export async function withCachedMarketData({file,appKey,appSecret,now=Date.now()},read){
  const id=createHash('sha256').update(appKey+'\n'+appSecret).digest('hex').slice(0,24);
  const saved=JSON.parse(await readFile(file,'utf8'));
  if(saved?.v!==1||saved.id!==id||!Number.isFinite(saved.until)||now>=saved.until||
     typeof saved.token!=='string'||!/^[\x21-\x7e]{1,4096}$/.test(saved.token))throw Error('KIS_AUTH');
  return read(saved.token,saved.until);
}

export function createKisClient({config,fetcher=fetch,WebSocketImpl=globalThis.WebSocket,
  clock=()=>new Date(),pause,tokenCache,cacheOnly=false,intervalMs=230,route='KRX'}={}){
  if(!['SOR','KRX'].includes(route))throw kisError('KIS_CONFIG','거래소 코드 오류');
  const marketCode=route==='SOR'?'UN':'J', tradeTr=route==='SOR'?'H0UNCNT0':'H0STCNT0';
  const {mode,appKey,appSecret,account:cano,product}=config??{};
  const printable=s=>typeof s==='string'&&/^[\x21-\x7e]{1,512}$/.test(s);
  if(mode!=='real'||product!=='01'||!printable(appKey)||!printable(appSecret)||!/^\d{8}$/.test(cano??''))
    throw kisError('KIS_CONFIG','실전 계좌 설정(KIS_MODE=real, 계좌 8자리, 상품코드 01)을 확인하세요.');
  const wait=pause??sleep;
  const account=Object.freeze({cano,product});
  const now=()=>clock().getTime();
  // REST 현재가의 수신 시각은 거래소 체결 시각이 아니다. 실전 전송 또는 구독 중인
  // 모의 연결은 전송 큐를 빠져나온 시점에도 해당 종목의 정상 체결이 있어야 한다.
  let requireTick=fetcher===globalThis.fetch;
  const ticksBySymbol=new Map();
  function checkTick(symbol,limit){
    const tick=ticksBySymbol.get(symbol),at=now();
    if(!tick||tick.socket.readyState!==1||tick.day!==seoulDay(new Date(at))||
        !(at-tick.time>=-2000&&at-tick.time<60000)||Math.abs(tick.price-limit)>limit*0.01)
      throw kisError('KIS_BLOCKED','최근 체결 시각·가격 또는 거래 상태를 확인하지 못해 전송하지 않았습니다.',{sent:false});
    if(route==='SOR'){
      const d=new Date(at+32400000), minute=d.getUTCHours()*60+d.getUTCMinutes();
      if((minute<540||minute>=940)&&!(tick.bid>0&&tick.ask>=tick.bid&&tick.ask<=tick.bid*1.005))
        throw kisError('KIS_BLOCKED','연장장 호가 미확인 또는 매수·매도 호가 차이 0.5% 초과입니다.',{sent:false});
    }
  }

  async function http(url,options){
    const response=await fetcher(url,{...options,redirect:'error',cache:'no-store',credentials:'omit',
      signal:AbortSignal.timeout(8000)});
    return {status:response.status,headers:response.headers,data:await readBody(response,url)};
  }

  // ---- 호출 간격을 지키는 직렬 큐 (주문 관련 요청은 먼저) ----
  const high=[],low=[];
  // 계좌 원장 요청은 별도 간격을 두고, 제한 응답은 같은 클라이언트 전체에 적용한다.
  const pendingReads=new Map();
  let draining=false,lastStart=-Infinity,lastLedger=-Infinity,coolUntil=0;
  const ledgerGap=1100;
  const rateDelays=[1500,3000,6000];
  async function drain(){
    if(draining)return;
    draining=true;
    while(high.length||low.length){
      let job;
      try{
        job=high.shift()??low.shift();
        job.resolve(await job.run());
      }catch(error){(job??high.shift()??low.shift())?.reject(error);}
    }
    draining=false;
  }
  const enqueue=(run,urgent)=>new Promise((resolve,reject)=>{
    (urgent?high:low).push({run,resolve,reject});
    drain();
  });

  // ---- 접근 토큰 ----
  const cacheId=createHash('sha256').update(appKey+'\n'+appSecret).digest('hex').slice(0,24);
  let token=null,until=0,attemptAt=null,issuing=null,loaded=false;
  async function loadCache(){
    if(loaded&&(!cacheOnly||token&&now()<until))return;
    loaded=true;
    if(!tokenCache)return;
    try{
      const saved=JSON.parse(await readFile(tokenCache,'utf8'));
      if(saved?.v!==1||saved.id!==cacheId)return;
      if(Number.isFinite(saved.attemptAt))attemptAt=saved.attemptAt;
      if(printable4k(saved.token)&&Number.isFinite(saved.until)){token=saved.token;until=saved.until;}
    }catch{/* 캐시가 없거나 깨졌으면 새로 발급한다. */}
  }
  async function saveCache(){
    if(!tokenCache)return;
    const temporary=tokenCache+'.'+randomUUID()+'.tmp';
    try{
      await mkdir(dirname(tokenCache),{recursive:true});
      await writeFile(temporary,JSON.stringify({v:1,id:cacheId,token,until,attemptAt}),{flag:'wx',mode:0o600});
      await rename(temporary,tokenCache);
    }catch{await rm(temporary,{force:true}).catch(()=>{});}
  }
  const printable4k=s=>typeof s==='string'&&/^[\x21-\x7e]{1,4096}$/.test(s);
  async function issue(){
    if(attemptAt!==null&&Math.abs(now()-attemptAt)<tokenGapMs){
      throw kisError('KIS_TOKEN_WAIT','접근 토큰은 1분에 한 번만 발급합니다. 잠시 뒤 다시 시도하세요.',
        {retryAfterMs:tokenGapMs-Math.max(0,now()-attemptAt)});
    }
    attemptAt=now();
    token=null;until=0;
    await saveCache(); // 다시 켜도 1분 제한을 지킨다.
    let auth,status;
    try{
      ({status,data:auth}=await http(new URL('/oauth2/tokenP',restBase),{method:'POST',
        headers:{'content-type':'application/json; charset=utf-8'},
        body:JSON.stringify({grant_type:'client_credentials',appkey:appKey,appsecret:appSecret})}));
    }catch{throw kisError('KIS_AUTH','한국투자증권 인증 통신에 실패했습니다.');}
    const msgCd=codeOf(auth.error_code)??codeOf(auth.msg_cd);
    if(status!==200||auth.error_code!==undefined||auth.error!==undefined||![undefined,'0'].includes(auth.rt_cd)||
        auth.token_type!==undefined&&String(auth.token_type).toLowerCase()!=='bearer'||!printable4k(auth.access_token)){
      throw kisError('KIS_AUTH','한국투자증권 인증에 실패했습니다'+(msgCd?' ('+msgCd+')':'')+'.',{msgCd});
    }
    const ends=[];
    if(Number(auth.expires_in)>0)ends.push(now()+Number(auth.expires_in)*1000);
    const stamp=Date.parse(String(auth.access_token_token_expired??'').replace(' ','T')+'+09:00');
    if(Number.isFinite(stamp))ends.push(stamp);
    token=auth.access_token;
    until=(ends.length?Math.min(...ends):now()+3600000)-600000;
    await saveCache();
  }
  async function authorize(){
    await loadCache();
    if(token&&now()<until)return token;
    if(cacheOnly)throw kisError('KIS_AUTH','사용 가능한 저장 접근 토큰이 없습니다. 자동 재발급은 꺼져 있습니다.');
    issuing??=issue().finally(()=>{issuing=null;});
    await issuing;
    return token;
  }

  // ---- 공통 요청 ----
  function request({method,path,tr,params,tr_cont='',beforeSend,permit}={}){
    const cancel=path===paths.cancel;
    let body;
    try{
      const post=path===paths.order||cancel;
      const allowed=method===(post?'POST':'GET')&&routes.get(path)?.includes(tr)&&
        params&&typeof params==='object'&&Object.values(params).every(v=>typeof v==='string')&&
        ['','N'].includes(tr_cont);
      if(!allowed)throw 0;
      body={...params}; // 호출자가 나중에 바꿔도 보내는 내용은 그대로다.
      if((accountPaths.has(path)||body.CANO!==undefined)&&(body.CANO!==cano||body.ACNT_PRDT_CD!==product))throw 0;
      if(cancel&&(permit!==cancelPermit||body.RVSE_CNCL_DVSN_CD!=='02'||body.QTY_ALL_ORD_YN!=='Y'||
        typeof beforeSend!=='function'||body.ORD_UNPR!=='0'||body.EXCG_ID_DVSN_CD!==route))throw 0;
      if(post&&!cancel&&!(Object.keys(body).sort().join()===orderKeys.join()&&tr_cont===''&&
        /^\d{6}$/.test(body.PDNO)&&body.PDNO!=='000000'&&body.ORD_DVSN==='00'&&body.EXCG_ID_DVSN_CD===route&&body.CNDT_PRIC===''&&
        body.SLL_TYPE===(tr==='TTTC0012U'?'':'01')&&
        /^[1-9]\d{0,8}$/.test(body.ORD_QTY)&&/^[1-9]\d{0,9}$/.test(body.ORD_UNPR)&&
        Number(body.ORD_QTY)*Number(body.ORD_UNPR)<=(tr==='TTTC0012U'?
          (route==='SOR'&&body.ORD_QTY==='1'?LIMITS.singleShareKrw:LIMITS.perStockKrw):LIMITS.sellOrderKrw)))throw 0;
    }catch{
      return Promise.reject(kisError('KIS_BLOCKED','허용되지 않은 증권사 요청을 차단했습니다.',{sent:false}));
    }
    const post=path===paths.order||cancel;
    // 처리 중인 동일 GET만 합친다. 주문 전용 조회와 주문 경계 너머로는 공유하지 않는다.
    const ledger=accountPaths.has(path);
    const key=urgentPaths.has(path)||beforeSend ? null :
      JSON.stringify([path,tr,tr_cont,Object.entries(body).sort(([a],[b])=>a.localeCompare(b))]);
    if(post)pendingReads.clear();
    if(key&&pendingReads.has(key))return pendingReads.get(key).then(r=>structuredClone(r));
    const work=enqueue(async()=>{
      for(let attempt=0;;attempt++){
        const at=now();
        const gap=Math.max(Math.min(lastStart+intervalMs-at,intervalMs),
          ledger?Math.min(lastLedger+ledgerGap-at,ledgerGap):0,Math.min(coolUntil-at,6000));
        if(gap>0)await wait(gap);
        let bearer;
        try{bearer=await authorize();}
        catch(error){throw Object.assign(error,{sent:false});}
        const url=new URL(path,restBase);
        if(!post)url.search=new URLSearchParams(body);
        let status,headers,data;
        if(post){
          pendingReads.clear(); // 대기 중 추가된 조회도 주문 경계에서 분리한다.
          if(!cancel&&requireTick)checkTick(body.PDNO,Number(body.ORD_UNPR));
          // 큐 대기·인증 도중의 긴급 정지와 승인 만료도 최종 전송 직전에 반영한다.
          if(beforeSend!==undefined){
            try{if(beforeSend()!==undefined)throw Error();}
            catch{throw kisError('KIS_BLOCKED','승인 만료 또는 정지로 전송하지 않았습니다.',{sent:false});}
          }
        }
        lastStart=now();
        if(ledger)lastLedger=lastStart;
        try{
          ({status,headers,data}=await http(url,{method,headers:{'content-type':'application/json; charset=utf-8',
            authorization:'Bearer '+bearer,appkey:appKey,appsecret:appSecret,tr_id:tr,tr_cont,custtype:'P'},
            ...(post?{body:JSON.stringify(body)}:{})}));
        }catch{
          throw kisError('KIS_NETWORK',post?'주문 응답을 받지 못했습니다. 다시 보내지 말고 주문 내역을 확인하세요.':
            '한국투자증권 조회 통신에 실패했습니다.',{sent:true});
        }
        const msgCd=codeOf(data.msg_cd)??codeOf(data.error_code);
        if(['EGW00121','EGW00123'].includes(msgCd)){token=null;until=0;if(!cacheOnly)await saveCache();}
        // 최초 조회 + 최대 두 번. 마지막 실패와 POST도 다음 호출을 늦추되 주문 자체는 재시도하지 않는다.
        if((status!==200||data.rt_cd!=='0')&&[data.msg_cd,data.error_code].some(c=>['EGW00201','EGW00215'].includes(codeOf(c)))){
          coolUntil=now()+rateDelays[attempt];
          if(!post&&attempt<rateDelays.length-1)continue;
        }
        const trId=headers.get('tr_id')?.trim();
        // 응답 불일치·게이트웨이 오류를 거부 확정으로 처리하면 중복 주문 위험이 있다.
        const trBad=trId&&trId!==tr&&!(post&&receiptOk(status,data,tr,trId));
        if(trBad||data.error_code||data.error||
           post&&status===200&&data.rt_cd!=='0'&&
           (data.rt_cd!=='1'||!msgCd?.startsWith('APBK')||Array.isArray(data.output)||
             Object.keys(data.output??{}).some(k=>k.toUpperCase()==='ODNO'&&data.output[k])))
          throw kisError('KIS_INVALID','한국투자증권 응답을 확인할 수 없습니다.',{sent:true,
            // 원인 구분용. 거래 ID와 코드 형식만 남기고 응답 본문은 남기지 않는다.
            why:trBad?'거래 ID '+(/^[A-Z0-9]{1,16}$/.test(trId)?trId:'형식 오류'):
              data.error_code||data.error?'오류 항목'+(msgCd?' '+msgCd:''):'처리 코드'+(msgCd?' '+msgCd:'')});
        if(status!==200||data.rt_cd!=='0'){
          const detail=cleanMessage(data.msg1);
          throw kisError(status===200&&typeof data.rt_cd==='string'?'KIS_REJECTED':'KIS_HTTP',
            '한국투자증권이 요청을 처리하지 않았습니다'+(msgCd?' ('+msgCd+')':' (HTTP '+Number(status)+')')+
            (detail?': '+detail:'.'),{msgCd,sent:true});
        }
        return {...data,tr_cont:headers.get('tr_cont')?.trim().toUpperCase()??''};
      }
    },urgentPaths.has(path));
    if(!key)return work;
    pendingReads.set(key,work);
    const clear=()=>{if(pendingReads.get(key)===work)pendingReads.delete(key);};
    work.then(clear,clear);
    return work.then(r=>structuredClone(r));
  }

  // 연속조회. 끝까지 읽지 못하면 일부만 돌려주지 않고 실패한다.
  async function pages({path,tr,params,fk='CTX_AREA_FK100',nk='CTX_AREA_NK100',max=50}){
    const out=[],seen=new Set();
    let query={...params,[fk]:'',[nk]:''},cont='';
    for(let page=0;page<max;page++){
      const body=await request({method:'GET',path,tr,params:query,tr_cont:cont});
      out.push(body);
      if(['','D','E'].includes(body.tr_cont))return out;
      need(['F','M'].includes(body.tr_cont),'tr_cont');
      const nextF=text(body[fk.toLowerCase()]),nextN=text(body[nk.toLowerCase()]);
      const cursor=nextF+'\n'+nextN;
      need((nextF||nextN)&&!seen.has(cursor),'연속조회 키');
      seen.add(cursor);
      query={...params,[fk]:nextF,[nk]:nextN};
      cont='N';
    }
    throw invalid('연속조회 한도 초과');
  }

  async function quote(symbol){
    checkSymbol(symbol);
    const {output:p}=await request({method:'GET',path:paths.quote,tr:'FHKST01010100',
      params:{FID_COND_MRKT_DIV_CODE:marketCode,FID_INPUT_ISCD:symbol}});
    need(p&&p.stck_shrn_iscd===symbol,'stck_shrn_iscd');
    const price=count(p.stck_prpr,'stck_prpr');
    need(price>0,'stck_prpr');
    const sign=p.prdy_vrss_sign;
    return {symbol,price,
      change:signed(money(p.prdy_vrss,'prdy_vrss'),sign),
      changeRate:signed(num(p.prdy_ctrt,'prdy_ctrt'),sign),
      open:count(p.stck_oprc,'stck_oprc'),high:count(p.stck_hgpr,'stck_hgpr'),low:count(p.stck_lwpr,'stck_lwpr'),
      volume:count(p.acml_vol,'acml_vol'),sector:text(p.bstp_kor_isnm),
      // 값이 없거나 'N'이 아니면 막는 쪽으로 본다. 종목상태 58=거래정지는 공식 샘플로 미확인.
      halted:p.temp_stop_yn!=='N'||p.iscd_stat_cls_code==='58'||p.sltr_yn==='Y',
      vi:p.vi_cls_code!=='N',
      at:clock().toISOString()};
  }

  async function minuteBars(symbol,date,end){
    checkSymbol(symbol);
    need(/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isInteger(end)&&end>=0&&end<1440,'minute');
    const time=[Math.floor(end/60),end%60].map(v=>String(v).padStart(2,'0')).join('')+'00';
    const {output2}=await request({method:'GET',path:paths.minutes,tr:'FHKST03010230',
      params:{FID_COND_MRKT_DIV_CODE:marketCode,FID_INPUT_ISCD:symbol,FID_INPUT_DATE_1:compact(date),
        FID_INPUT_HOUR_1:time,FID_PW_DATA_INCU_YN:'N',FID_FAKE_TICK_INCU_YN:''}});
    need(Array.isArray(output2),'output2');
    const list=new Map();
    for(const r of output2){
      const t=r.stck_cntg_hour;
      if(r.stck_bsop_date!==compact(date)||!clockTime(t))continue;
      const minute=Number(t.slice(0,2))*60+Number(t.slice(2,4));
      if(minute>end||minute<480||minute>=1200||list.has(minute))continue;
      const volume=count(r.cntg_vol,'cntg_vol');
      if(!volume)continue;
      const open=count(r.stck_oprc,'open'),close=count(r.stck_prpr,'close'),
        high=count(r.stck_hgpr,'high'),low=count(r.stck_lwpr,'low');
      need(low>0&&low<=Math.min(open,close)&&Math.max(open,close)<=high,'minuteOHLC');
      list.set(minute,{date,minute,open,high,low,close,volume});
    }
    return [...list.values()].sort((a,b)=>a.minute-b.minute);
  }
  async function investors(symbol){
    checkSymbol(symbol);
    const {output}=await request({method:'GET',path:paths.investors,tr:'FHKST01010900',
      params:{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol}});
    need(Array.isArray(output),'investors');
    return output;
  }
  async function headlines(symbol){
    checkSymbol(symbol);
    const {output}=await request({method:'GET',path:paths.headlines,tr:'FHKST01011800',
      params:{FID_NEWS_OFER_ENTP_CODE:'',FID_COND_MRKT_CLS_CODE:'',FID_INPUT_ISCD:symbol,FID_TITL_CNTT:'',
        FID_INPUT_DATE_1:'',FID_INPUT_HOUR_1:'',FID_RANK_SORT_CLS_CODE:'',FID_INPUT_SRNO:''}});
    need(Array.isArray(output),'news');
    return output;
  }

  async function dailyBars(symbol,n=60){
    checkSymbol(symbol);
    if(!Number.isSafeInteger(n)||n<1||n>400)throw kisError('KIS_INPUT','일봉 개수는 1~400입니다.');
    const bars=new Map();
    let end=seoulDay(clock());
    for(let page=0;page<6&&bars.size<n;page++){
      const start=shift(end,-140); // 한 번에 최대 100건
      const {output2}=await request({method:'GET',path:paths.daily,tr:'FHKST03010100',
        params:{FID_COND_MRKT_DIV_CODE:marketCode,FID_INPUT_ISCD:symbol,FID_INPUT_DATE_1:compact(start),
          FID_INPUT_DATE_2:compact(end),FID_PERIOD_DIV_CODE:'D',FID_ORG_ADJ_PRC:'0'}}); // 0=수정주가
      need(Array.isArray(output2),'output2');
      let oldest=null;
      for(const row of output2){
        if(!/^\d{8}$/.test(row?.stck_bsop_date??'')||!(Number(row.stck_clpr)>0))continue;
        const date=dashed(row.stck_bsop_date);
        need(isCalendarDay(date),'stck_bsop_date');
        if(!oldest||date<oldest)oldest=date;
        bars.set(date,{date,open:count(row.stck_oprc,'stck_oprc'),high:count(row.stck_hgpr,'stck_hgpr'),
          low:count(row.stck_lwpr,'stck_lwpr'),close:count(row.stck_clpr,'stck_clpr'),volume:count(row.acml_vol,'acml_vol')});
      }
      if(!oldest)break;
      end=shift(oldest,-1);
    }
    return [...bars.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-n);
  }

  async function balance(){
    const list=await pages({path:paths.balance,tr:'TTTC8434R',params:{CANO:cano,ACNT_PRDT_CD:product,
      AFHR_FLPR_YN:'N',OFL_YN:'',INQR_DVSN:'02',UNPR_DVSN:'01',FUND_STTL_ICLD_YN:'N',
      FNCG_AMT_AUTO_RDPT_YN:'N',PRCS_DVSN:'00'}});
    const holdings=[],seen=new Set();
    let totals=null;
    for(const body of list){
      need(Array.isArray(body.output1)&&Array.isArray(body.output2),'output1/output2');
      if(body.output2.length)totals=body.output2[0];
      for(const row of body.output1){
        const symbol=row?.pdno,shares=count(row?.hldg_qty,'hldg_qty');
        need(typeof symbol==='string'&&/^[0-9A-Z]{6,7}$/.test(symbol)&&!seen.has(symbol),'pdno');
        seen.add(symbol);
        if(!shares)continue;
        const sellable=count(row.ord_psbl_qty,'ord_psbl_qty');
        need(sellable<=shares,'ord_psbl_qty');
        holdings.push({symbol,name:text(row.prdt_name),shares,sellable,
          avgPrice:num(row.pchs_avg_pric,'pchs_avg_pric'),price:money(row.prpr,'prpr'),
          value:money(row.evlu_amt,'evlu_amt'),pnl:money(row.evlu_pfls_amt,'evlu_pfls_amt'),
          pnlRate:num(row.evlu_pfls_rt,'evlu_pfls_rt')});
      }
    }
    need(totals,'output2');
    return {at:clock().toISOString(),
      depositKrw:money(totals.dnca_tot_amt,'dnca_tot_amt'),
      d2DepositKrw:money(totals.prvs_rcdl_excc_amt,'prvs_rcdl_excc_amt'),
      totalAssetKrw:money(totals.tot_evlu_amt,'tot_evlu_amt'),
      stockValueKrw:money(totals.scts_evlu_amt,'scts_evlu_amt'),
      purchaseKrw:money(totals.pchs_amt_smtl_amt,'pchs_amt_smtl_amt'),
      evalPnlKrw:money(totals.evlu_pfls_smtl_amt,'evlu_pfls_smtl_amt'),
      prevTotalAssetKrw:optional(totals.bfdy_tot_asst_evlu_amt,v=>money(v,'bfdy_tot_asst_evlu_amt')),
      holdings};
  }

  // 미수 없는 금액·수량(nrcvb_*). ORD_DVSN=01은 submitCash와 같은 기준(종목 증거금률 반영).
  async function buyable(symbol,price){
    checkSymbol(symbol);
    if(!Number.isSafeInteger(price)||price<=0)throw kisError('KIS_INPUT','주문 가격이 잘못되었습니다.');
    const {output}=await request({method:'GET',path:paths.buyable,tr:'TTTC8908R',
      params:{CANO:cano,ACNT_PRDT_CD:product,PDNO:symbol,ORD_UNPR:String(price),ORD_DVSN:'01',
        CMA_EVLU_AMT_ICLD_YN:'N',OVRS_ICLD_YN:'N'}});
    need(output,'output');
    return {amountKrw:count(output.nrcvb_buy_amt,'nrcvb_buy_amt'),shares:count(output.nrcvb_buy_qty,'nrcvb_buy_qty')};
  }

  function range({from,to}={}){
    const today=seoulDay(clock());
    const end=checkDay(to??today),start=checkDay(from??end);
    if(start>end)throw kisError('KIS_INPUT','조회 기간이 잘못되었습니다.');
    return {start,end,today};
  }

  // TTTC0081R은 최근 3개월 전용. 그 전 기간 TR은 허용 목록에 넣지 않았다.
  async function orders(period){
    const {start,end,today}=range(period);
    if(start<shift(today,-89))throw kisError('KIS_INPUT','주문 조회는 최근 3개월 이내만 지원합니다.');
    const list=await pages({path:paths.ccld,tr:'TTTC0081R',params:{CANO:cano,ACNT_PRDT_CD:product,
      INQR_STRT_DT:compact(start),INQR_END_DT:compact(end),SLL_BUY_DVSN_CD:'00',PDNO:'',ORD_GNO_BRNO:'',
      ODNO:'',INQR_DVSN:'00',CCLD_DVSN:'00',INQR_DVSN_1:'',INQR_DVSN_3:'00',EXCG_ID_DVSN_CD:'ALL'}});
    const out=[],seen=new Set();
    for(const body of list){
      need(Array.isArray(body.output1),'output1');
      for(const row of body.output1){
        need(row&&text(row.odno),'odno');
        const order=orderRow(row,today);
        need(order.day>=start&&order.day<=end,'ord_dt');
        const key=order.day+order.orderNo+order.symbol;
        need(!seen.has(key),'중복 주문번호');
        seen.add(key);
        out.push(order);
      }
    }
    return out;
  }

  const validOrderNumber=no=>typeof no==='string'&&/^\d{1,10}$/.test(no)&&Number(no)>0;
  async function cancelList(){
    const list=await pages({path:paths.cancellable,tr:'TTTC0084R',params:{CANO:cano,ACNT_PRDT_CD:product,
      INQR_DVSN_1:'0',INQR_DVSN_2:'0'}});
    return list.flatMap(b=>{
      // 주문번호 자체를 판독할 수 없는 행이 있으면 '목록에 없음'으로 처리할 수 없다.
      need(Array.isArray(b.output)&&b.output.every(row=>validOrderNumber(row?.odno)),'cancel list');
      return b.output;
    });
  }
  async function remainingFor(orderNo){
    if(!validOrderNumber(orderNo))throw kisError('KIS_INPUT','잔량 조회 주문번호가 잘못되었습니다.');
    const rows=(await cancelList()).filter(r=>Number(r.odno)===Number(orderNo));
    need(rows.length<=1,'cancel match');
    return rows.length?count(rows[0].psbl_qty,'psbl_qty'):0;
  }
  // 취소 가능 목록과 원주문을 대조한 뒤, 잔량 전부 취소만 허용한다.
  async function cancelRemainder(o,claim,beforeSend){
    need(o.day===seoulDay(clock())&&o.route===route&&['buy','sell'].includes(o.side)&&
      /^\d{6}$/.test(o.symbol)&&/^\d{10}$/.test(o.orderNo)&&Number(o.orderNo)>0&&
      Number.isSafeInteger(o.remaining)&&o.remaining>0&&o.price>0&&typeof claim==='function','cancel input');
    const rows=(await cancelList()).filter(r=>Number(r.odno)===Number(o.orderNo));
    const r=rows[0];
    need(rows.length===1&&r.pdno===o.symbol&&r.sll_buy_dvsn_cd===(o.side==='buy'?'02':'01')&&
      r.ord_dvsn_cd==='00'&&r.excg_id_dvsn_cd===route&&/^\d{5}$/.test(r.ord_gno_brno)&&
      /^\d{1,10}$/.test(r.odno)&&(!r.orgn_odno||/^0+$/.test(r.orgn_odno))&&
      clockTime(r.ord_tmd)===o.time&&count(r.ord_qty,'ord_qty')===o.shares&&
      count(r.ord_unpr,'ord_unpr')===o.price&&count(r.tot_ccld_qty,'filled')===o.filled&&
      count(r.psbl_qty,'psbl_qty')===o.remaining,'cancel match');
    const at=Date.parse(o.day+'T'+o.time+'+09:00');
    const verify=()=>{
      need(o.day===seoulDay(clock())&&now()-at>CANCEL_AFTER_MS,'cancel age');
      beforeSend();
    };
    verify();
    await claim();
    const data=await request({method:'POST',path:paths.cancel,tr:'TTTC0013U',permit:cancelPermit,beforeSend:verify,
      params:{CANO:cano,ACNT_PRDT_CD:product,KRX_FWDG_ORD_ORGNO:r.ord_gno_brno,ORGN_ODNO:o.orderNo,
        ORD_DVSN:'00',RVSE_CNCL_DVSN_CD:'02',ORD_QTY:String(o.remaining),ORD_UNPR:'0',
        QTY_ALL_ORD_YN:'Y',EXCG_ID_DVSN_CD:route}});
    const no=data.output?.ODNO??data.output?.odno;
    need(/^\d{1,10}$/.test(no)&&Number(no)>0&&Number(no)!==Number(o.orderNo),'cancel receipt');
  }

  async function realizedPnl(period){
    const {start,end}=range(period);
    const list=await pages({path:paths.profit,tr:'TTTC8715R',params:{CANO:cano,ACNT_PRDT_CD:product,
      SORT_DVSN:'00',INQR_STRT_DT:compact(start),INQR_END_DT:compact(end),CBLC_DVSN:'00',PDNO:''}});
    let total=null,rows=0;
    for(const body of list){
      need(Array.isArray(body.output1),'output1');
      rows+=body.output1.length;
      const summary=Array.isArray(body.output2)?body.output2[0]:body.output2;
      if(summary&&summary.tot_rlzt_pfls!==undefined)total=summary;
    }
    if(!total){need(rows===0,'output2');return {realizedKrw:0,feeTaxKrw:0};}
    // 증권사 실현손익에 매수 수수료가 반영된다. 비용 합계는 참고용이며 다시 빼지 않는다.
    return {realizedKrw:money(total.tot_rlzt_pfls,'tot_rlzt_pfls'),
      feeTaxKrw:money(total.tot_fee,'tot_fee')+money(total.tot_tltx,'tot_tltx')};
  }

  const holidays=new Map(); // 공식 안내: 휴장일 조회는 가급적 하루 1회
  async function isTradingDay(value,{refresh=false}={}){
    checkDay(value);
    const today=seoulDay(clock()),cached=holidays.get(value);
    if(!refresh&&cached?.asked===today)return cached.open;
    if(refresh)holidays.delete(value);
    const {output}=await request({method:'GET',path:paths.holiday,tr:'CTCA0903R',
      params:{BASS_DT:compact(value),CTX_AREA_FK:'',CTX_AREA_NK:''}});
    need(Array.isArray(output),'output');
    for(const row of output){
      if(!/^\d{8}$/.test(row?.bass_dt??'')||!['Y','N'].includes(row.opnd_yn))continue;
      holidays.set(dashed(row.bass_dt),{asked:today,open:row.opnd_yn==='Y'}); // opnd_yn=개장일
    }
    const found=holidays.get(value);
    need(found?.asked===today,'bass_dt');
    return found.open;
  }

  // ---- 실시간 체결가 H0UNCNT0(통합) / H0STCNT0(KRX) ----
  let approval=null,approvedAt=0;
  async function approvalKey(){
    if(approval&&now()-approvedAt<23*3600000)return approval;
    const result=await enqueue(()=>http(new URL('/oauth2/Approval',restBase),{method:'POST',
      headers:{'content-type':'application/json; charset=utf-8'},
      body:JSON.stringify({grant_type:'client_credentials',appkey:appKey,secretkey:appSecret})}),false)
      .catch(()=>{throw kisError('KIS_AUTH','실시간 접속키 발급 통신에 실패했습니다.');});
    if(result.status!==200||!printable(result.data.approval_key))
      throw kisError('KIS_AUTH','실시간 접속키 발급에 실패했습니다.');
    approval=result.data.approval_key;
    approvedAt=now();
    return approval;
  }

  function stream(symbols,{onTick=()=>{},onStatus=()=>{}}={}){
    requireTick=true;
    const clean=list=>{
      const set=new Set(list);
      set.forEach(checkSymbol);
      if(set.size>maxSymbols)throw kisError('KIS_INPUT','실시간 종목은 최대 '+maxSymbols+'개입니다.');
      return set;
    };
    let wanted=clean(symbols),socket=null,key=null,closed=false,failures=0,timer=null,scheduled=false;
    // 주문 전 확인용 캐시가 무효화돼도 마지막 체결의 순서는 기억한다.
    const latestTrades=new Map();
    const emit=(fn,value)=>{try{fn(value);}catch{/* 화면 쪽 오류가 연결을 끊지 않게 한다. */}};
    const isOpen=ws=>ws===socket&&ws.readyState===1;
    function register(ws,symbol,type,renewing=false){
      if(!isOpen(ws))return false;
      try{
        ws.send(JSON.stringify({header:{approval_key:key,custtype:'P',tr_type:type,'content-type':'utf-8'},
          body:{input:{tr_id:tradeTr,tr_key:symbol}}}));
        return true;
      }catch{
        if(!renewing)drop(ws);
        return false;
      }
    }
    function retry(){
      if(closed||scheduled)return;
      scheduled=true;
      const delay=Math.min(30000,1000*2**Math.min(failures,5));
      failures++;
      if(failures>2)approval=null; // 접속키가 거절됐을 수 있다.
      const run=()=>{scheduled=false;timer=null;if(!closed)connect();};
      if(pause)Promise.resolve(pause(delay)).then(run,()=>{scheduled=false;});
      else timer=setTimeout(run,delay);
    }
    function drop(ws){
      if(ws!==socket)return;
      for(const symbol of wanted)ticksBySymbol.delete(symbol);
      socket=null;
      try{ws.close();}catch{/* 이미 닫힘 */}
      if(closed)return;
      emit(onStatus,'closed');
      retry();
    }
    function ticks(raw){
      const [flag,trId,total,payload]=raw.split('|');
      if(flag!=='0'||trId!==tradeTr||!payload)return; // 체결가는 암호화 대상이 아니다.
      const fields=payload.split('^'),records=Number(total),size=fields.length/records;
      if(!Number.isSafeInteger(records)||records<1||!Number.isSafeInteger(size)||size<(route==='SOR'?47:46)){
        for(const symbol of wanted)ticksBySymbol.delete(symbol);
        return;
      }
      for(let i=0;i<records;i++){
        // 순서: 0 종목, 1 체결시각, 2 현재가, 3 부호, 4 전일대비, 5 등락률, 13 누적거래량, 33 영업일, 35 거래정지
        const f=fields.slice(i*size,(i+1)*size);
        if(!wanted.has(f[0]))continue;
        const active=ticksBySymbol.get(f[0]),previous=latestTrades.get(f[0]);
        ticksBySymbol.delete(f[0]);
        const price=Number(f[2]),change=Number(f[4]),rate=Number(f[5]),volume=Number(f[13]);
        if(!Number.isSafeInteger(price)||price<=0||!clockTime(f[1])||!/^\d{8}$/.test(f[33])||
          ![change,rate,volume].every(Number.isFinite)){
          if(f[35]==='Y')emit(onTick,{symbol:f[0],halted:true});
          continue;
        }
        const tradeDay=dashed(f[33]),tradeTime=clockTime(f[1]);
        const time=Date.parse(tradeDay+'T'+tradeTime+'+09:00'),received=clock(),lag=+received-time;
        const newer=!previous||time>previous.time||(time===previous.time&&volume>previous.volume);
        // 정상 체결이 여전히 유효할 때만 같은 체결의 호가 갱신을 허용한다.
        const bookUpdate=active?.socket===socket&&active.time===time&&active.volume===volume&&active.price===price;
        if(f[35]==='N'&&Number.isSafeInteger(volume)&&volume>0&&tradeDay===seoulDay(received)&&
            lag>=-2000&&lag<60000&&(newer||bookUpdate)){
          if(newer)latestTrades.set(f[0],{time,volume});
          ticksBySymbol.set(f[0],{socket,price,volume,ask:Number(f[10]),bid:Number(f[11]),day:tradeDay,time});
          failures=0;
        }
        emit(onTick,{symbol:f[0],price,change:signed(change,f[3]),changeRate:signed(rate,f[3]),volume,
          tradeDay,tradeTime,at:received.toISOString(),halted:f[35]!=='N'});
      }
    }
    function message(ws,raw){
      if(!isOpen(ws)||typeof raw!=='string')return;
      if(raw[0]==='0'||raw[0]==='1'){ticks(raw);return;}
      let data;
      try{data=JSON.parse(raw);}catch{return;}
      if(data?.header?.tr_id==='PINGPONG'){
        // 공식 Python 샘플은 같은 내용을 PONG 프레임으로 돌려준다. Node 내장 WebSocket에는 pong()이 없어
        // 같은 내용을 문자 프레임으로 돌려준다(실서버 동작 미확인).
        try{typeof ws.pong==='function'?ws.pong(raw):ws.send(raw);}catch{drop(ws);}
        return;
      }
      const reply=data?.body;
      if(reply&&reply.rt_cd!=='0'&&!/ALREADY IN SUBSCRIBE/i.test(reply.msg1??'')){
        for(const symbol of wanted)ticksBySymbol.delete(symbol);
        emit(onStatus,'error');
        if(/approval/i.test(reply.msg1??'')){approval=null;drop(ws);}
      }
    }
    async function connect(){
      try{
        key=await approvalKey();
        if(closed)return;
        const ws=new WebSocketImpl(streamUrl);
        socket=ws;
        ws.onopen=()=>{
          if(ws!==socket)return;
          emit(onStatus,'open');
          for(const symbol of wanted)register(ws,symbol,'1');
        };
        ws.onmessage=event=>message(ws,event.data);
        ws.onerror=()=>{if(ws===socket){emit(onStatus,'error');drop(ws);}};
        ws.onclose=()=>drop(ws);
      }catch{
        if(closed)return;
        socket=null;
        emit(onStatus,'error');
        retry();
      }
    }
    connect();
    return {
      // 조용한 연결에서 서버가 잃은 구독만 보충한다. 원래 목록·소켓·접속키는 유지한다.
      // 중복 구독 응답은 기존 처리대로 무시하며 새 체결이 와야 회복으로 판정한다.
      renew(){
        const ws=socket;
        if(closed||!ws||!isOpen(ws)||!wanted.size)return false;
        for(const symbol of wanted)ticksBySymbol.delete(symbol);
        for(const symbol of wanted)if(!register(ws,symbol,'1',true))return false;
        return true;
      },
      update(next){
        if(closed)return;
        const set=clean(next),ws=socket,before=wanted;
        wanted=set;
        for(const symbol of before)if(!set.has(symbol))ticksBySymbol.delete(symbol);
        if(!ws)return;
        for(const symbol of before)if(!set.has(symbol))register(ws,symbol,'2');
        for(const symbol of set)if(!before.has(symbol))register(ws,symbol,'1');
      },
      close(){
        if(closed)return;
        closed=true;
        for(const symbol of wanted)ticksBySymbol.delete(symbol);
        clearTimeout(timer);
        const ws=socket;
        socket=null;
        try{ws?.close();}catch{/* 이미 닫힘 */}
        emit(onStatus,'closed');
      }
    };
  }

  return Object.freeze({account,request,quote,minuteBars,headlines,investors,dailyBars,balance,buyable,orders,remainingFor,cancelRemainder,realizedPnl,isTradingDay,stream});
}

// inquire-daily-ccld 한 행 → 앱 주문. 가짜 클라이언트도 같은 함수를 쓴다.
export function orderRow(row,today){
  need(/^\d{8}$/.test(row.ord_dt??''),'ord_dt');
  need(/^\d{1,10}$/.test(row.odno??'')&&Number(row.odno)>0,'odno');
  need(['01','02'].includes(row.sll_buy_dvsn_cd),'sll_buy_dvsn_cd');
  const day=dashed(row.ord_dt);
  const shares=count(row.ord_qty,'ord_qty'),filled=count(row.tot_ccld_qty,'tot_ccld_qty');
  const remaining=count(row.rmn_qty,'rmn_qty');
  const cancelled=optional(row.cnc_cfrm_qty??row.cncl_cfrm_qty,v=>count(v,'cnc_cfrm_qty'))??0;
  const rejected=optional(row.rjct_qty,v=>count(v,'rjct_qty'))??0;
  const filledAmount=count(row.tot_ccld_amt,'tot_ccld_amt');
  need(shares>0&&filled+remaining+cancelled+rejected<=shares,'체결 수량');
  need((filled>0)===(filledAmount>0),'tot_ccld_amt');
  need(typeof row.pdno==='string'&&/^[0-9A-Z]{6,7}$/.test(row.pdno.trim()),'pdno');
  const original=text(row.orgn_odno);
  const originalNo=/^\d{1,10}$/.test(original)&&Number(original)>0?original.padStart(10,'0'):'';
  const ended=filled?'partial-cancelled':'cancelled';
  let status;
  // 미확인: 취소 요청이 별도 행(원주문번호 + cncl_yn=Y)으로 오는 형태는 실계좌로 확인하지 못했다.
  if(originalNo&&row.cncl_yn==='Y'&&!filled&&!remaining)status='cancelled';
  else if(filled===shares)status='filled';
  else if(rejected>0&&!remaining)status=filled?'partial-cancelled':'rejected';
  else if((cancelled>0||row.cncl_yn==='Y')&&!remaining)status=ended;
  else if(day<today)status=ended; // 지난 날의 당일 주문은 더 체결되지 않는다.
  else status=filled?'partial':'open'; // 당일인데 불분명하면 미체결로 남긴다.
  return {day,orderNo:row.odno.padStart(10,'0'),originalNo,time:clockTime(row.ord_tmd??''),
    symbol:text(row.pdno),name:text(row.prdt_name),side:row.sll_buy_dvsn_cd==='02'?'buy':'sell',
    shares,price:count(row.ord_unpr,'ord_unpr'),filled,filledAmount,
    remaining,cancelled,rejected,status};
}
