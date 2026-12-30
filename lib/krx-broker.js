// Local-only KIS read adapter. OAuth and balance are the only permitted routes.
import {join} from 'node:path';
import {desktopState} from '../public/desktop.js';
import {krxSymbol} from '../public/krx-result.js';
import {exchangeBoards} from '../public/market-scope.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {assertFreshDecision} from './decision-audit.js';
import {decodeKrxAutoBytes,krxAutoReceiptLimit,readKrxAutoBytes} from './krx-auto-file.js';
import {hasObservationFields,parseKisJson,readKisResponse} from './krx-kis-input.js';

const environments=Object.freeze({
  paper:{base:'https://openapivts.koreainvestment.com:29443',trId:'VTTC8434R'},
  real:{base:'https://openapi.koreainvestment.com:9443',trId:'TTTC8434R'}
});
const tokenPath='/oauth2/tokenP';
const balancePath='/uapi/domestic-stock/v1/trading/inquire-balance';
const quantity=value=>typeof value==='string' && /^\d+$/.test(value) &&
  Number.isSafeInteger(Number(value)) ? Number(value) : null;
const won=value=>typeof value==='string' && /^-?\d+$/.test(value) &&
  Number.isSafeInteger(Number(value)) ? Number(value) : null;
const scalar=s=>typeof s==='string' && s.length>0 && s.length<512 && /^[\x21-\x7E]+$/.test(s);
const safeError=what=>Error('한국투자증권 '+what+' 실패. 설정·권한·거래 환경을 확인하세요.');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const realReadConfigs=new WeakSet();
const iso=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;

export function kisBalanceConfig(env=process.env,{allowReal=false}={}){
  const mode=env.KIS_MODE===undefined?'paper':env.KIS_MODE;
  if (typeof mode!=='string'||!Object.hasOwn(environments,mode) || (mode==='real' && allowReal!==true)) {
    throw Error('기본은 모의 계좌입니다. 실계좌 조회에는 KIS_MODE=real과 --real이 모두 필요합니다.');
  }
  const {KIS_APP_KEY:appKey,KIS_APP_SECRET:appSecret,KIS_ACCOUNT_NO:account,KIS_ACCOUNT_PRODUCT:product='01'}=env;
  if (!scalar(appKey) || !scalar(appSecret) || typeof account!=='string'||!/^\d{8}$/.test(account) ||
      typeof product!=='string'||!/^\d{2}$/.test(product)) {
    throw Error('전용 로컬 KIS 환경 파일에서 키와 계좌번호(8자리), 상품코드(2자리)를 확인하세요.');
  }
  const config=Object.freeze({mode,appKey,appSecret,account,product});
  if(mode==='real')realReadConfigs.add(config);
  return config;
}

export async function inquireKisBalance(config,{fetcher=fetch,pause=delay,now=()=>new Date()}={}){
  const {mode,appKey,appSecret,account,product}=config;
  if (typeof mode!=='string'||!Object.hasOwn(environments,mode)||(mode==='real'&&!realReadConfigs.has(config)))
    throw Error('지원하지 않는 증권 계좌 환경입니다.');
  const host=environments[mode];
  async function call(path,options,label) {
    try {
      const url=new URL(path,host.base);
      const response=await fetcher(url,{...options,redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(12000)});
      return {body:await readKisResponse(response,url),header:response.headers};
    } catch { throw safeError(label); }
  }
  const {body:auth}=await call(tokenPath,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({grant_type:'client_credentials',appkey:appKey,appsecret:appSecret})},'인증');
  if (Object.hasOwn(auth,'error_code')||Object.hasOwn(auth,'error')||![undefined,'0'].includes(auth.rt_cd)||
      !scalar(auth?.access_token) || typeof auth.token_type!=='string' ||
      auth.token_type.toLowerCase()!=='bearer') throw safeError('인증');
  const holdings=new Map(), cursors=new Set(),symbols=new Set();
  let fk='',nk='', totals=null;
  for(let page=0;page<10;page++){
    const search=new URLSearchParams({CANO:account,ACNT_PRDT_CD:product,AFHR_FLPR_YN:'N',OFL_YN:'',
      INQR_DVSN:'01',UNPR_DVSN:'01',FUND_STTL_ICLD_YN:'N',FNCG_AMT_AUTO_RDPT_YN:'N',
      PRCS_DVSN:'00',CTX_AREA_FK100:fk,CTX_AREA_NK100:nk});
    const {body,header}=await call(balancePath+'?'+search,{method:'GET',headers:{
      authorization:'Bearer '+auth.access_token,appkey:appKey,appsecret:appSecret,custtype:'P',
      tr_id:host.trId,tr_cont:page?'N':''
    }},'잔고 조회');
    if (!['0',0].includes(body?.rt_cd) || !Array.isArray(body.output1) || !Array.isArray(body.output2) ||
        body.output2.length>1 || header.has('tr_id')&&header.get('tr_id')!==host.trId) {
      throw safeError('잔고 조회');
    }
    const record=body.output2[0];
    if(body.output2.length){
      const depositKrw=won(record?.dnca_tot_amt),accountValuationKrw=won(record?.tot_evlu_amt);
      if(depositKrw===null||accountValuationKrw===null||totals&&
          (totals.depositKrw!==depositKrw||totals.accountValuationKrw!==accountValuationKrw))throw safeError('잔고 합계 검증');
      totals={depositKrw,accountValuationKrw};
    }
    for(const entry of body.output1) {
      const symbol=entry?.pdno, shares=quantity(entry?.hldg_qty), sellableShares=quantity(entry?.ord_psbl_qty);
      if (!krxSymbol(symbol) || shares===null || sellableShares===null || sellableShares>shares || symbols.has(symbol)) {
        throw safeError('잔고 검증');
      }
      symbols.add(symbol);
      if (shares>0) {
        const closingRefKrw=quantity(entry.prpr);
        if(closingRefKrw===null)throw safeError('잔고 검증');
        holdings.set(symbol,{symbol,shares,sellableShares,closingRefKrw});
      }
    }
    const cont=header.get('tr_cont')?.toUpperCase();
    if (['D','E'].includes(cont)) {
      if(!totals)throw safeError('잔고 합계 검증');
      return {mode,readOnly:true,queriedAt:now().toISOString(),holdings:[...holdings.values()],totals};
    }
    if(!['F','M'].includes(cont))throw safeError('잔고 연속 조회');
    fk=typeof body.ctx_area_fk100==='string'?body.ctx_area_fk100.trim():'';
    nk=typeof body.ctx_area_nk100==='string'?body.ctx_area_nk100.trim():'';
    const cursor=fk+'\n'+nk;
    if ((!fk&&!nk) || fk.length>100 || nk.length>100 || cursors.has(cursor)) throw safeError('잔고 연속 조회');
    cursors.add(cursor);
    if(page<9) await pause(mode==='paper'?1100:200);
  }
  throw safeError('잔고 연속 조회');
}

export async function loadKrxReviewTickets(folder,decisionName,now=new Date()){
  if(typeof decisionName!=='string'||!/^[0-9]{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z(?:\.claim-\d{1,15}-[1-9]\d{0,2})?\.json$/.test(decisionName))
    throw Error('kr:validate가 기록한 검증 원장 파일명만 지정하세요.');
  // Current v2 claim ledgers need the original packet, review rights and portfolio checks.
  // Never retry a rejected claim as an unscoped legacy record.
  if(decisionName.includes('.claim-')){
    const {loadKisClaimReview}=await import('./krx-kis-decision.js');
    const {result,expiresAt,synthetic}=await loadKisClaimReview(folder,decisionName,now);
    return {...reviewTickets(result,expiresAt),synthetic};
  }
  const raw=decodeKrxAutoBytes(await readKrxAutoBytes(join(folder,'decisions',decisionName),krxAutoReceiptLimit));
  if(!raw)throw Error('검증 원장을 읽을 수 없습니다.');
  const entry=parseKisJson(raw),{recordedAt,result}=entry??{};
  if(!iso(recordedAt)||!iso(result?.checkedAt))throw Error('모의 원장 기록 시각이 잘못되었습니다.');
  if (entry.version!==undefined || entry.claimId!==undefined || entry.packetHash!==undefined ||
      entry.claimedSymbols!==undefined || result?.claimId!==undefined || result?.synthetic!==undefined ||
      entry.synthetic!==undefined||hasObservationFields(entry)||
      result?.market!=='KRX' || result.state!=='complete' || hasObservationFields(result) ||
      result.reviewPolicy!==krxReviewPolicy ||
      new Date(result.checkedAt).toISOString().replaceAll(':','-')+'.json'!==decisionName ||
      !(now-Date.parse(recordedAt)>=0 && now-Date.parse(recordedAt)<krxBarMs) ||
      !(Date.parse(recordedAt)>=Date.parse(result.checkedAt))) {
    throw Error('최근 한국장 수동 검증 원장만 검토할 수 있습니다.');
  }
  desktopState(result);
  assertFreshDecision(result,now);
  return reviewTickets(result,new Date(Math.min(Date.parse(result.checkedAt),Date.parse(recordedAt),
    ...changesOf(result).map(row=>Date.parse(row.quoteAt)))+krxBarMs).toISOString());
}

const changesOf=result=>result.rows.filter(row=>Object.hasOwn(row,'targetBps')&&row.targetBps!==row.currentBps);
function reviewTickets(result,expiresAt){
  const changes=changesOf(result);
  if(!iso(result.checkedAt)||!iso(expiresAt)||changes.some(r=>!exchangeBoards.includes(r.listingMarket)||!iso(r.quoteAt)))
    throw Error('모의 검토 종목의 시장과 관측 시각을 확인하세요.');
  return {mode:'manual-review',submission:false,checkedAt:result.checkedAt,
    expiresAt,
    note:'모의 검증 원장의 비중 변경 메모입니다. 금액·수량·지정가·매수가능금액·미체결은 증권사에서 직접 확인하세요. 주문이 전송되지 않습니다.',
    tickets:changes.map(row=>({symbol:row.symbol,listingMarket:row.listingMarket,
      direction:row.targetBps>row.currentBps?'비중 확대 검토':'비중 축소 검토',currentBps:row.currentBps,
      targetBps:row.targetBps,quoteAt:row.quoteAt}))};
}
