// Local-only KIS read adapter. OAuth and balance are the only permitted routes.
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {desktopState} from '../public/desktop.js';
import {krxSymbol} from '../public/krx-result.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {assertFreshDecision} from './decision-audit.js';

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

export function kisBalanceConfig(env=process.env,{allowReal=false}={}){
  const mode=env.KIS_MODE || 'paper';
  if (!Object.hasOwn(environments,mode) || (mode==='real' && !allowReal)) {
    throw Error('기본은 모의 계좌입니다. 실계좌 조회에는 KIS_MODE=real과 --real이 모두 필요합니다.');
  }
  const {KIS_APP_KEY:appKey,KIS_APP_SECRET:appSecret,KIS_ACCOUNT_NO:account,KIS_ACCOUNT_PRODUCT:product='01'}=env;
  if (!scalar(appKey) || !scalar(appSecret) || !/^\d{8}$/.test(account??'') || !/^\d{2}$/.test(product)) {
    throw Error('전용 로컬 KIS 환경 파일에서 키와 계좌번호(8자리), 상품코드(2자리)를 확인하세요.');
  }
  return {mode,appKey,appSecret,account,product};
}

export async function inquireKisBalance(config,{fetcher=fetch,pause=delay,now=()=>new Date()}={}){
  const host=environments[config.mode];
  if (!Object.hasOwn(environments,config.mode)) throw Error('지원하지 않는 증권 계좌 환경입니다.');
  const {appKey,appSecret,account,product}=config;
  async function call(path,options,label) {
    try {
      const response=await fetcher(new URL(path,host.base),{...options,redirect:'error',signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw Error('broker HTTP error');
      return {body:await response.json(),header:response.headers};
    } catch { throw safeError(label); }
  }
  const {body:auth}=await call(tokenPath,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({grant_type:'client_credentials',appkey:appKey,appsecret:appSecret})},'인증');
  if (!scalar(auth?.access_token) || typeof auth.token_type!=='string' ||
      auth.token_type.toLowerCase()!=='bearer') throw safeError('인증');
  const holdings=new Map(), cursors=new Set();
  let fk='',nk='', totals=null;
  for(let page=0;page<10;page++){
    const search=new URLSearchParams({CANO:account,ACNT_PRDT_CD:product,AFHR_FLPR_YN:'N',OFL_YN:'',
      INQR_DVSN:'02',UNPR_DVSN:'01',FUND_STTL_ICLD_YN:'N',FNCG_AMT_AUTO_RDPT_YN:'N',
      PRCS_DVSN:'00',CTX_AREA_FK100:fk,CTX_AREA_NK100:nk});
    const {body,header}=await call(balancePath+'?'+search,{method:'GET',headers:{
      authorization:'Bearer '+auth.access_token,appkey:appKey,appsecret:appSecret,custtype:'P',
      tr_id:host.trId,tr_cont:page?'N':''
    }},'잔고 조회');
    if (String(body?.rt_cd)!=='0' || !Array.isArray(body.output1) || !Array.isArray(body.output2)) {
      throw safeError('잔고 조회');
    }
    const record=body.output2[0];
    if (record && totals===null) totals={depositKrw:won(record.dnca_tot_amt),accountValuationKrw:won(record.tot_evlu_amt)};
    for(const entry of body.output1) {
      const symbol=entry?.pdno, shares=quantity(entry?.hldg_qty), sellableShares=quantity(entry?.ord_psbl_qty);
      if (!krxSymbol(symbol) || shares===null || sellableShares===null || sellableShares>shares || holdings.has(symbol)) {
        throw safeError('잔고 검증');
      }
      if (shares>0) holdings.set(symbol,{symbol,shares,sellableShares,closingRefKrw:quantity(entry.prpr)});
    }
    if (!['F','M'].includes(header.get('tr_cont')?.toUpperCase())) {
      return {mode:config.mode,readOnly:true,queriedAt:now().toISOString(),holdings:[...holdings.values()],
        totals:totals??{depositKrw:null,accountValuationKrw:null}};
    }
    fk=typeof body.ctx_area_fk100==='string'?body.ctx_area_fk100.trim():'';
    nk=typeof body.ctx_area_nk100==='string'?body.ctx_area_nk100.trim():'';
    const cursor=fk+'\n'+nk;
    if ((!fk&&!nk) || fk.length>100 || nk.length>100 || cursors.has(cursor)) throw safeError('잔고 연속 조회');
    cursors.add(cursor);
    if(page<9) await pause(config.mode==='paper'?600:200);
  }
  throw safeError('잔고 연속 조회');
}

export async function loadKrxReviewTickets(folder,decisionName,now=new Date()){
  // Accept only the basename emitted by kr:validate, not an arbitrary JSON source.
  // 지금의 kr:validate는 "시각.claim-검토권ID.json"으로 저장한다. 이전 이름은 그대로 읽는다.
  const named=/^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z)(?:\.claim-(\d{1,15}(?:-[1-9]\d{0,2})?))?\.json$/.exec(decisionName??'');
  if (!named) {
    throw Error('kr:validate가 기록한 검증 원장 파일명만 지정하세요.');
  }
  const {recordedAt,result,claimId,claimedSymbols}=JSON.parse(await readFile(join(folder,'decisions',decisionName),'utf8'));
  if (result?.market!=='KRX' || result.state!=='complete' || result.observationOnly ||
      result.reviewPolicy!==krxReviewPolicy ||
      new Date(result.checkedAt).toISOString().replaceAll(':','-')!==named[1] ||
      (named[2]!==undefined && (claimId!==named[2] || !Array.isArray(claimedSymbols) || !Array.isArray(result.rows) ||
        result.rows.some(row=>Object.hasOwn(row??{},'targetBps') && row.targetBps!==row.currentBps && !claimedSymbols.includes(row.symbol)))) ||
      !(now-Date.parse(recordedAt)>=0 && now-Date.parse(recordedAt)<krxBarMs) ||
      !(Date.parse(recordedAt)>=Date.parse(result.checkedAt))) {
    throw Error('최근 한국장 수동 검증 원장만 검토할 수 있습니다.');
  }
  desktopState(result);
  assertFreshDecision(result,now);
  const changes=result.rows.filter(row=>Object.hasOwn(row,'targetBps') && row.targetBps!==row.currentBps);
  return {mode:'manual-review',submission:false,checkedAt:result.checkedAt,
    expiresAt:new Date(Math.min(Date.parse(result.checkedAt),Date.parse(recordedAt),
      ...changes.map(row=>Date.parse(row.quoteAt)))+krxBarMs).toISOString(),
    note:'모의 검증 원장의 비중 변경 메모입니다. 금액·수량·지정가·매수가능금액·미체결은 증권사에서 직접 확인하세요. 주문이 전송되지 않습니다.',
    tickets:changes.map(row=>({symbol:row.symbol,listingMarket:row.listingMarket,
      direction:row.targetBps>row.currentBps?'비중 확대 검토':'비중 축소 검토',currentBps:row.currentBps,
      targetBps:row.targetBps,quoteAt:row.quoteAt}))};
}
