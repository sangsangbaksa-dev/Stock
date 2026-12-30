import {isKrxSession,krxKnown,krxOpenAt} from './krx-sessions.js';
// 한국투자증권 시세를 우리 서버(/api/market)로 받아 화면에 쓸 모양으로 바꾼다. 키는 서버에만 있다.
// 연결 전이거나 받지 못하면 null이나 state로 알리고, 화면은 원래 내용을 그대로 둔다.
export const marketPath='/api/market';
export const maxCodes=30;
const codeOk=s=>typeof s==='string'&&/^[0-9A-Z]{6}$/.test(s)&&/\d/.test(s);
const num=n=>typeof n==='number'&&Number.isFinite(n);
// API 응답도 화면에서 다시 확인합니다. 가격·등락·등락률은 한 쌍의 기준가를 가리켜야 합니다.
export function validMarketMove(q){
  if(!q||![q.price,q.change,q.rate].every(num)||q.price<=0||q.price-q.change<=0)return false;
  const expected=q.change/(q.price-q.change)*100;
  // Rate is in percentage points and reported to two decimals. Allow a
  // rounding/truncation tick, never a contrary sign or a nonzero rate for
  // zero won change. A nonzero small change may round to zero.
  if(q.change===0&&q.rate!==0||q.change!==0&&q.rate!==0&&Math.sign(q.change)!==Math.sign(q.rate))return false;
  return Number.isFinite(expected)&&Math.abs(expected-q.rate)<=.010000001;
}
// Optional OHLC can be missing at pre-open. Validate its internal range
// independently of the current-price basis; no extended-hours assumption.
export function cleanMarketAuxiliary(q){
  const keys=['open','high','low'],out={};
  for(const k of keys)if(Object.hasOwn(q,k))out[k]=num(q[k])&&q[k]>0?q[k]:null;
  const {open,high,low}=out,has=n=>num(n);
  if(has(high)&&has(low)&&high<low||has(open)&&has(high)&&open>high||has(open)&&has(low)&&open<low){
    for(const k of keys)if(Object.hasOwn(q,k))out[k]=null;
  }
  if(Object.hasOwn(q,'volume'))out.volume=Number.isSafeInteger(q.volume)&&q.volume>=0?q.volume:null;
  return out;
}
const stamp=iso=>{
  const m=typeof iso==='string'&&iso.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/);
  if(!m)return NaN;
  const t=Date.parse(iso);
  return Number.isFinite(t)&&new Date(t).toISOString()===m[1]+'.'+(m[2]??'').padEnd(3,'0')+'Z'?t:NaN;
};

export function marketQuery({codes=null,chart=null}={}){
  if(chart!==null){if(codes!==null||!codeOk(chart))return null;return marketPath+'?chart='+chart;}
  if(codes===null)return marketPath;
  if(!Array.isArray(codes)&&!(codes instanceof Set))return null;
  const list=[...new Set(codes)].filter(codeOk).slice(0,maxCodes).sort();
  return list.length?marketPath+'?codes='+list.join(','):null;
}

// 서버가 없는 곳(내려받은 화면, 정적 복사본)이나 끊긴 네트워크에서는 null.
export async function loadMarket(ask={},{fetcher=globalThis.fetch?.bind(globalThis),timeout=15000}={}){
  const path=marketQuery(ask);
  if(!path||!fetcher)return null;
  try{
    const res=await fetcher(path,{signal:AbortSignal.timeout(timeout),headers:{accept:'application/json'}});
    if(!res.ok)return null;
    const body=await res.json();
    return body&&['off','ok','partial','error'].includes(body.state)?body:null;
  }catch{return null;}
}

const hhmm=iso=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso));
const monthDay=iso=>{const [,m,d]=new Date(Date.parse(iso)+9*3600000).toISOString().slice(0,10).split('-');return Number(m)+'/'+Number(d);};

// Do not let an otherwise valid response claim observations after the
// device/request clock. A mismatched clock is unverified, not current data.
export const futureMarketTime=(data,now=Date.now())=>Number.isFinite(stamp(data?.fetchedAt))&&stamp(data.fetchedAt)>now;
// The provider's phase cannot make a future same-day close real. The
// bounded exchange calendar and the KST fetch timestamp are independent checks.
export function expectedMarketSession(data){
  const at=stamp(data?.fetchedAt);if(!Number.isFinite(at))return null;
  const day=new Date(at+9*3600000).toISOString().slice(0,10);
  const weekend=[0,6].includes(new Date(day+'T00:00:00Z').getUTCDay());
  if(weekend)return 'closed';
  if(day<krxKnown.from||day>krxKnown.to)return null;
  if(!isKrxSession(day))return 'closed';
  const open=Date.parse(day+'T'+krxOpenAt(day)+':00+09:00'),close=Date.parse(day+'T15:30:00+09:00');
  return at<open?'before':at<close?'open':'after';
}
export const marketSessionMismatch=data=>{
  const expected=expectedMarketSession(data);
  return expected!==null&&['before','open','after','closed'].includes(data?.session)&&data.session!==expected;
};
export const marketPollingSession=data=>marketSessionMismatch(data)?expectedMarketSession(data):data?.session;
export function sameDayMarketCloseVerified(data){
  if(data?.session!=='after'||marketSessionMismatch(data))return false;
  const at=stamp(data.fetchedAt),day=Number.isFinite(at)?new Date(at+9*3600000).toISOString().slice(0,10):null;
  return !!day&&at>=Date.parse(day+'T15:30:00+09:00');
}
export function marketTime(data,now=Date.now()){
  if(!data||!Number.isFinite(now)||!Number.isFinite(stamp(data.fetchedAt))||futureMarketTime(data,now))return '';
  const at=monthDay(data.fetchedAt)+' '+hhmm(data.fetchedAt)+' 조회';
  if(marketSessionMismatch(data))return at+' · 조회 시각과 장 상태가 달라 장 상태 미확인';
  return {open:at+' · 장중, 실시간은 아니에요',before:at+' · 장 시작 전이라 직전 거래일 값이에요',
    after:at+' · 정규장이 끝난 뒤 값이에요',closed:at+' · 휴장일이라 직전 거래일 값이에요'}[data.session]??at;
}

// Equal observations must not silently revise price evidence. Compare only
// normalized display evidence, not transport metadata or object key order.
export function marketOrderConflict(previous,received,project){
  const a=stamp(previous?.fetchedAt),b=stamp(received?.fetchedAt);
  if(!Number.isFinite(a)||!Number.isFinite(b))return false;
  if(b<a)return true;
  return b===a&&(previous.session!==received.session||JSON.stringify(project(previous))!==JSON.stringify(project(received)));
}
export const quoteEvidence=(data,code)=>{
  const q=quoteOf(data,code);
  return q?['price','change','rate','prevClose','open','high','low','volume'].map(k=>q[k]??null):null;
};
export const marketOrderNote='이전 조회 시각이거나 같은 시각의 값이 달라 새 시세를 표시하지 않았어요.';
// 왜 안 보이는지 주인이 바로 고칠 수 있는 말로.
export function marketReason(data,now=Date.now()){
  if(futureMarketTime(data,now))return '조회 시각이 현재보다 뒤예요. 기기의 날짜와 시각을 확인해 주세요.';
  if(!data||data.state==='ok')return '';
  if(data.state==='partial')return '일부 시세를 받지 못했어요.';
  return {keys:'한국투자증권 키를 넣으면 시세가 나와요.',mode:'KIS_MODE는 real이나 paper로 넣어야 해요.',
    auth:'한국투자증권 인증이 안 됐어요. 키와 KIS_MODE를 확인해 주세요.',limit:'호출 한도에 걸렸어요. 잠시 뒤 다시 받아요.',
    paper:'지수는 모의투자 키로 받을 수 없어요. 실전투자 키가 필요해요.'}[data.reason]??'지금은 시세를 받지 못했어요.';
}
export const quoteOf=(data,code)=>{
  if(!codeOk(code))return null;
  const q=data?.quotes?.[code];
  return validMarketMove(q)&&(!Object.hasOwn(q,'prevClose')||num(q.prevClose)&&q.prevClose===q.price-q.change)?{...q,...cleanMarketAuxiliary(q)}:null;
};
