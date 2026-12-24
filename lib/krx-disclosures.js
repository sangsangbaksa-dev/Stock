import {randomUUID} from 'node:crypto';
import {lstat,mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {seoulDay} from './krx-universe.js';
import {krxDilutiveTitle} from '../public/krx-dilution-guard.js';

const endpoint='https://opendart.fss.or.kr/api/list.json';
const filingViewer='https://dart.fss.or.kr/dsaf001/main.do';
const symbolFormat=/^[0-9A-Z]{6}$/;
const dayFormat=/^\d{4}-\d{2}-\d{2}$/;
const idFormat=/^\d{14}$/;
const localName=day=>day+'.json';
const maxPages=40;
// 실행 중인 조회는 운영체제 잠금으로 구분한다. PC가 꺼지거나 창을 닫아도 잠금이 남지 않는다.
// 이전 버전의 표시 폴더는 자동으로 지우지 않고 지울 폴더를 알려 준다.
const busy=async(folder,marker)=>({mode:'busy',source:'OpenDART',
  reason:await lstat(join(folder,marker)).then(()=>true,()=>false)?
    '이전 버전의 실행 표시가 남아 있어요. 다른 kr:events 창이 모두 꺼져 있으면 '+join('disclosures',marker)+' 폴더를 지우고 다시 실행하세요.':
    '다른 kr:events가 조회 중이에요. 잠시 뒤 다시 실행하세요.'});
const cleanText=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&
  !/[\u0000-\u001f\u007f]/.test(value)?value.trim():null;
const audiences=new Set(['Y','K','N']);
const dayText=(value)=>dayFormat.test(value??'')&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const int=value=>typeof value==='number'?value:typeof value==='string'&&/^\d+$/.test(value)?Number(value):NaN;
const error=(message,code='invalid')=>Object.assign(Error(message),{code});

const misconduct=/(?:횡령|배임)(?:\s*[·ㆍ/]\s*(?:횡령|배임))?\s*(?:혐의|발생|고소|고발)/;
const cleared=/(?:횡령|배임).{0,20}(?:무혐의|혐의\s*없(?:음|다)|불송치|무죄)/;
export const materialKrxMisconduct=title=>typeof title==='string'&&misconduct.test(title)&&!cleared.test(title);

export function classifyDisclosure(title) {
  if (materialKrxMisconduct(title)) return 'misconduct';
  if (/매매거래정지|상장폐지(?:결정|사유)|부도발생|회생절차(?:개시|신청)/.test(title)) return 'continuity';
  if (/유상증자결정|회사합병결정|영업(?:양수|양도)결정/.test(title)) return 'corporate-action';
  // 전환사채·신주인수권부사채·전환청구 같은 희석 공시는 확대 차단 근거로 저장한다(public/krx-dilution-guard.js).
  if (krxDilutiveTitle(title)) return 'dilution';
  if (/영업\s*\(?잠정\)?\s*실적|매출액또는손익구조.*변경/.test(title)) return 'earnings';
  return null;
}

function normalize(row,date){
  const filingId=row?.rcept_no, corpCode=row?.corp_code, publishedDate=row?.rcept_dt;
  const title=cleanText(row?.report_nm,500),name=cleanText(row?.corp_name,160);
  // Do not link provider rows whose receipt identifier contradicts its filing day.
  // A wrong-day ID could otherwise send the operator to a different filing.
  if(!idFormat.test(filingId??'')||!filingId.startsWith(date)||!/^\d{8}$/.test(corpCode??'')||publishedDate!==date||!title||!name)
    throw error('OpenDART 공시 기본 정보가 일치하지 않습니다.');
  const officialCode=typeof row.stock_code==='string'?row.stock_code.trim():'';
  const symbol=audiences.has(row.corp_cls)&&symbolFormat.test(officialCode)&&/\d/.test(officialCode)?officialCode:null;
  return {filingId,corpCode,symbol,name,title,publishedDate:publishedDate.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'),
    category:typeof row.rm==='string'&&row.rm.includes('철')?null:classifyDisclosure(title),
    url:filingViewer+'?rcpNo='+filingId};
}

// OpenDART 목록을 끝 페이지까지 받는다. 한 페이지라도 어긋나면 전체를 버린다.
async function fetchPages(query,key,toFiling,{get=globalThis.fetch,pageLimit=maxPages}={}){
  const filings=new Map();
  let totalPages=1,totalCount,pageSize;
  for(let page=1;page<=totalPages;page++){
    const url=new URL(endpoint);
    url.search=new URLSearchParams({crtfc_key:key,...query,sort:'date',sort_mth:'desc',page_no:String(page),page_count:'100'});
    let data;
    try{
      const response=await get(url,{redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok) throw Error('http');
      data=await response.json();
    }catch{
      // Provider errors can contain the request URL, which carries the operator's key.
      throw error('OpenDART에 연결하지 못했습니다.','unavailable');
    }
    if(data?.status==='013'&&page===1) return [];
    if(data?.status!=='000'){
      const status=/^\d{3}$/.test(data?.status??'')?data.status:'응답 오류';
      throw error('OpenDART 조회가 완료되지 않았습니다. ('+status+')',
        ['010','011','012','020','901'].includes(status)?'provider-restricted':'unavailable');
    }
    const pages=int(data.total_page), count=int(data.total_count), size=int(data.page_count);
    if(int(data.page_no)!==page||!Number.isSafeInteger(pages)||pages<1||pages>pageLimit||
        !Number.isSafeInteger(size)||size<1||size>100||!Number.isSafeInteger(count)||count<1||Math.ceil(count/size)!==pages||
        (page>1&&(pages!==totalPages||count!==totalCount||size!==pageSize))||
        !Array.isArray(data.list)||data.list.length!==Math.min(size,count-(page-1)*size))
      throw error('OpenDART 공시 목록이 완결되지 않았습니다. 다음 조회에서 다시 확인합니다.');
    if(page===1){totalPages=pages;totalCount=count;pageSize=size;}
    for(const row of data.list){
      const filing=toFiling(row);
      if(filings.has(filing.filingId)) throw error('OpenDART 페이지에서 중복 접수번호가 확인됐습니다.');
      filings.set(filing.filingId,filing);
    }
  }
  return [...filings.values()];
}

export async function fetchKrxDisclosures(day,key,{get=globalThis.fetch}={}){
  if(!dayFormat.test(day??'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||!dayText(day))
    throw error('공시 조회 날짜를 확인하세요.');
  if(!/^[0-9A-Za-z]{40}$/.test(key??'')) throw error('로컬 MARKET_DESK_DART_KEY 설정이 필요합니다.','not-configured');
  const date=day.replaceAll('-','');
  return fetchPages({bgn_de:date,end_de:date},key,row=>normalize(row,date),{get});
}

// ── 희석 공시 보충 조회 ──────────────────────────────────────
// kr:events 감시를 켜기 전 기간이나 PC를 끈 날의 희석 공시를 한 번에 채운다.
// 주요사항보고(B: 유상증자·전환사채·신주인수권부사채·교환사채 발행결정)와
// 거래소공시(I: 전환청구권·신주인수권 행사, 추가상장)만 받는다. 회사 코드 없이 묻는
// OpenDART 기간 제한(3개월) 때문에 90일씩 나눠 받는다. 희석 제목이 아닌 행은 저장하지 않는다.
export const krxDilutionBackfillFile='dilution-backfill.json';
const backfillTypes=['B','I'], chunkDays=90, backfillPageLimit=1000;
const addDays=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);

export async function fetchKrxDilutionFilings(from,to,key,{get=globalThis.fetch}={}){
  if(!dayText(from)||!dayText(to)||from>to) throw error('공시 보충 기간을 확인하세요.');
  if(!/^[0-9A-Za-z]{40}$/.test(key??'')) throw error('로컬 MARKET_DESK_DART_KEY 설정이 필요합니다.','not-configured');
  const out=new Map();
  for(let start=from;start<=to;start=addDays(start,chunkDays)){
    const end=addDays(start,chunkDays-1)<to?addDays(start,chunkDays-1):to;
    const bgn=start.replaceAll('-',''),fin=end.replaceAll('-','');
    for(const type of backfillTypes){
      const rows=await fetchPages({bgn_de:bgn,end_de:fin,pblntf_ty:type},key,row=>{
        const date=row?.rcept_dt;
        if(!/^\d{8}$/.test(date??'')||date<bgn||date>fin) throw error('OpenDART 공시 기본 정보가 일치하지 않습니다.');
        return normalize(row,date);
      },{get,pageLimit:backfillPageLimit});
      for(const row of rows){
        // 같은 공시가 두 유형에 함께 나오면 한 번만 저장한다.
        // category가 비어 있으면 OpenDART가 철회 표시한 공시다.
        if(row.symbol&&row.category&&krxDilutiveTitle(row.title)&&!out.has(row.filingId))
          out.set(row.filingId,{filingId:row.filingId,corpCode:row.corpCode,symbol:row.symbol,publishedDate:row.publishedDate,title:row.title});
      }
    }
  }
  return [...out.values()].sort((a,b)=>b.filingId.localeCompare(a.filingId));
}

export async function backfillKrxDilutionFilings(folder,key,{clock=()=>new Date(),load=fetchKrxDilutionFilings,lookbackDays=180}={}){
  if(!/^[0-9A-Za-z]{40}$/.test(key??'')) throw error('로컬 MARKET_DESK_DART_KEY 설정이 필요합니다.','not-configured');
  await mkdir(folder,{recursive:true,mode:0o700});
  const {acquireKrxDisclosureBackfillLock}=await import('./krx-scan-lock.js');
  const release=await acquireKrxDisclosureBackfillLock(folder);
  if(!release) return busy(folder,'.backfill');
  try{
    const to=seoulDay(clock()), from=addDays(to,-lookbackDays);
    const filings=await load(from,to,key);
    const checkedAt=clock().toISOString();
    if(seoulDay(new Date(checkedAt))!==to) throw error('한국시간 날짜가 바뀌어 다음 조회에서 다시 확인합니다.');
    // 접수일이 기간 밖인 행이 있으면 저장하지 않는다. 같은 종목코드를 두 회사가 쓴 경우는
    // 확대를 막는 쪽이 안전하므로 둘 다 남기고 conflicts에 적는다.
    const owners=new Map(),conflicts=new Set();
    for(const f of filings){
      if(!dayFormat.test(f?.publishedDate??'')||f.publishedDate<from||f.publishedDate>to||!idFormat.test(f.filingId??'')||!symbolFormat.test(f.symbol??''))
        throw error('보충 조회 결과가 기간과 맞지 않습니다.');
      if(owners.has(f.symbol)&&owners.get(f.symbol)!==f.corpCode) conflicts.add(f.symbol);
      owners.set(f.symbol,f.corpCode);
    }
    const state={version:1,source:'OpenDART',scope:'dilutive-filings-only',types:backfillTypes,from,to,checkedAt,complete:true,
      count:filings.length,conflicts:[...conflicts].sort(),filings};
    const file=join(folder,krxDilutionBackfillFile),temporary=file+'.'+randomUUID()+'.tmp';
    try {
      await writeFile(temporary,JSON.stringify(state)+'\n',{mode:0o600,flag:'wx'});
      await rename(temporary,file);
    } finally {await rm(temporary,{force:true});}
    return {mode:'backfilled',source:'OpenDART',from,to,checkedAt,count:filings.length,
      symbols:new Set(filings.map(f=>f.symbol)).size,file};
  } finally {release();}
}

function eventIndex(filings){
  const owners=new Map(), conflicting=new Set();
  for(const row of filings){
    if(!row.symbol) continue;
    if(owners.has(row.symbol)&&owners.get(row.symbol)!==row.corpCode) conflicting.add(row.symbol);
    owners.set(row.symbol,row.corpCode);
  }
  const linked=filings.filter(row=>row.symbol&&!conflicting.has(row.symbol));
  return {linked,conflicts:[...conflicting].sort()};
}

async function readOptional(file){
  try{return JSON.parse(await readFile(file,'utf8'));}catch(err){if(err.code!=='ENOENT') throw err;return null;}
}

// This watch only produces receipt-time alerts. OpenDART's listing has no publication
// timestamp: firstSeenAt is never used as evidence that a candle followed publication.
export async function pollKrxDisclosures(folder,key,{clock=()=>new Date(),load=fetchKrxDisclosures}={}){
  if(!/^[0-9A-Za-z]{40}$/.test(key??'')) throw error('로컬 MARKET_DESK_DART_KEY 설정이 필요합니다.','not-configured');
  await mkdir(folder,{recursive:true,mode:0o700});
  const {acquireKrxDisclosurePollLock}=await import('./krx-scan-lock.js');
  const release=await acquireKrxDisclosurePollLock(folder);
  if(!release) return busy(folder,'.poll');
  try{
    const day=seoulDay(clock()), file=join(folder,localName(day));
    const previous=await readOptional(file);
    if(previous&& (previous.version!==1||previous.day!==day||!Array.isArray(previous.known)||
        !previous.known.every(id=>idFormat.test(id))||!Array.isArray(previous.alerts)||
        !Number.isFinite(Date.parse(previous.checkedAt)))) throw error('이전 공시 기록을 확인할 수 없습니다.');
    const filings=await load(day,key);
    const observed=clock();
    if(seoulDay(observed)!==day) throw error('한국시간 날짜가 바뀌어 다음 조회에서 다시 확인합니다.');
    if(previous&&+observed<Date.parse(previous.checkedAt)) throw error('PC 시간이 이전 공시 조회보다 앞섭니다.');
    const firstPoll=!previous&&!(await readdir(folder)).some(name=>/^\d{4}-\d{2}-\d{2}\.json$/.test(name)&&name<localName(day));
    const {linked,conflicts}=eventIndex(filings);
    // Retain receipts missing from a subsequent snapshot so a withdrawn or revised
    // filing cannot be reported as newly received if its old row reappears.
    const known=new Set(previous?.known??[]), checkedAt=observed.toISOString();
    const material=linked.filter(x=>x.category).map(x=>({...x,priceStatus:'unconfirmed',modelEligible:false}));
    const newAlerts=firstPoll?[]:material.filter(x=>!known.has(x.filingId)).map(x=>({...x,firstSeenAt:checkedAt}));
    for(const row of linked) known.add(row.filingId);
    if(known.size>maxPages*200) throw error('일일 공시 저장 한도를 넘었습니다. 자동 결과를 바꾸지 않습니다.');
    const meta={version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',day,checkedAt,complete:true,
      reports:filings.length,linked:linked.length,unlinked:filings.length-linked.length,conflicts,
      material:material.length,hasPublicationTime:false};
    const state={...meta,known:[...known],alerts:[...(previous?.alerts??[]),...newAlerts],
      currentMaterial:material};
    const temporary=file+'.'+randomUUID()+'.tmp';
    try {
      await writeFile(temporary,JSON.stringify(state)+'\n',{mode:0o600,flag:'wx'});
      await rename(temporary,file);
    } finally {await rm(temporary,{force:true});}
    return {...meta,mode:firstPoll?'baseline':'polled',newAlerts,file};
  } finally {release();}
}
