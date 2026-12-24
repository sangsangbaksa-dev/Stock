// 한국투자증권 시세를 우리 서버(/api/market)로 받아 화면에 쓸 모양으로 바꾼다. 키는 서버에만 있다.
// 연결 전이거나 받지 못하면 null이나 state로 알리고, 화면은 원래 내용을 그대로 둔다.
export const marketPath='/api/market';
export const maxCodes=30;
const codeOk=s=>typeof s==='string'&&/^[0-9A-Z]{6}$/.test(s)&&/\d/.test(s);
const num=n=>typeof n==='number'&&Number.isFinite(n);

export function marketQuery({codes=null,chart=null}={}){
  if(chart!==null){if(!codeOk(chart))return null;return marketPath+'?chart='+chart;}
  if(codes===null)return marketPath;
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

// 조회 시각을 그대로 적는다. 실시간이라고 쓰지 않는다.
export function marketTime(data){
  if(!data||typeof data.fetchedAt!=='string'||!Number.isFinite(Date.parse(data.fetchedAt)))return '';
  const at=monthDay(data.fetchedAt)+' '+hhmm(data.fetchedAt)+' 조회';
  return {open:at+' · 장중, 실시간은 아니에요',before:at+' · 장 시작 전이라 직전 거래일 값이에요',
    after:at+' · 정규장이 끝난 뒤 값이에요',closed:at+' · 휴장일이라 직전 거래일 값이에요'}[data.session]??at;
}

// 왜 안 보이는지 주인이 바로 고칠 수 있는 말로.
export function marketReason(data){
  if(!data||data.state==='ok')return '';
  if(data.state==='partial')return '일부 시세를 받지 못했어요.';
  return {keys:'한국투자증권 키를 넣으면 시세가 나와요.',mode:'KIS_MODE는 real이나 paper로 넣어야 해요.',
    auth:'한국투자증권 인증이 안 됐어요. 키와 KIS_MODE를 확인해 주세요.',limit:'호출 한도에 걸렸어요. 잠시 뒤 다시 받아요.',
    paper:'지수는 모의투자 키로 받을 수 없어요. 실전투자 키가 필요해요.'}[data.reason]??'지금은 시세를 받지 못했어요.';
}
export const quoteOf=(data,code)=>{const q=data?.quotes?.[code];return q&&num(q.price)&&num(q.change)&&num(q.rate)?q:null;};
