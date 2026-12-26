import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {KRX_DILUTION_GUARD,krxDilutionStatus} from '../public/krx-dilution-guard.js';
import {krxDilutionBackfillFile} from './krx-disclosures.js';

// 하루 한 번 KIS 마스터의 상장주식수를 로컬에 남겨 신주 상장을 날짜별 비율로 찾는다.
// 외부로 보내지 않고 모델 입력에도 넣지 않는다. 계좌 정보는 없다.
const dayFormat=/^\d{4}-\d{2}-\d{2}$/;
const fileFormat=/^(\d{4}-\d{2}-\d{2})\.json$/;
const symbolFormat=/^[0-9A-Z]{6}$/;
const validDay=day=>{
  if(typeof day!=='string'||!dayFormat.test(day))return false;
  const at=Date.parse(day+'T00:00:00Z');return Number.isFinite(at)&&new Date(at).toISOString().slice(0,10)===day;
};
const marketKey=market=>['KOSPI','KOSDAQ','KONEX'].includes(market)?market:null;

async function readJson(file){
  try{return JSON.parse(await readFile(file,'utf8'));}catch(err){if(err.code==='ENOENT')return null;throw err;}
}
async function listDays(folder){
  try{return (await readdir(folder)).map(name=>name.match(fileFormat)?.[1]).filter(validDay).sort();}
  catch(err){if(err.code==='ENOENT')return [];throw err;}
}

// dates: {KOSPI:'YYYY-MM-DD',...}. 시장별 기준일이 다르면 하루 값으로 섞지 않는다.
export async function saveKrxShareSnapshot(root,dates,listings){
  const days=[...new Set(Object.values(dates??{}))];
  if(days.length!==1||!validDay(days[0]))return null;
  const shares={},marketBySymbol={};
  for(const row of listings??[]){
    if(!symbolFormat.test(row?.symbol??'')||!Number.isSafeInteger(row.listedShares)||row.listedShares<=0)continue;
    const market=marketKey(row.market),prior=marketBySymbol[row.symbol]??null;
    if(Object.hasOwn(shares,row.symbol)&&(shares[row.symbol]!==row.listedShares||prior&&market&&prior!==market))return null;
    shares[row.symbol]=row.listedShares;
    if(market)marketBySymbol[row.symbol]=market;
  }
  if(!Object.keys(shares).length)return null;
  const folder=join(root,'shares');
  await mkdir(folder,{recursive:true,mode:0o700});
  const file=join(folder,days[0]+'.json'),tmp=file+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(tmp,JSON.stringify({version:1,day:days[0],source:'한국투자증권 종목 마스터',shares,marketBySymbol})+'\n',{mode:0o600});
    await rename(tmp,file);
  }finally{await rm(tmp,{force:true});}
  return file;
}

const addDays=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
async function readBackfill(root){
  const state=await readJson(join(root,'disclosures',krxDilutionBackfillFile)).catch(()=>null);
  return state?.version===1&&state.complete===true&&validDay(state.from)&&validDay(state.to)&&state.from<=state.to&&
    Number.isFinite(Date.parse(state.checkedAt))&&Array.isArray(state.filings)?state:null;
}

// 로컬 OpenDART 기록(kr:events 일별 파일과 --backfill 보충 파일)에서 이 종목의 공시 제목만 모은다. 원문은 읽지 않는다.
async function localFilings(root,day,lookbackDays){
  const folder=join(root,'disclosures'),from=addDays(day,-lookbackDays);
  const out=new Map();
  const add=row=>{
    if(!symbolFormat.test(row?.symbol??'')||typeof row.title!=='string'||!validDay(row.publishedDate))return;
    if(row.publishedDate<from||row.publishedDate>day)return;
    const list=out.get(row.symbol)??[];
    if(!list.some(f=>f.filingId===row.filingId))list.push({filingId:row.filingId,publishedDate:row.publishedDate,title:row.title});
    out.set(row.symbol,list);
  };
  for(const d of (await listDays(folder)).filter(d=>d>=from&&d<=day)){
    const state=await readJson(join(folder,d+'.json')).catch(()=>null);
    for(const row of [...(state?.currentMaterial??[]),...(state?.alerts??[])])add(row);
  }
  for(const row of (await readBackfill(root))?.filings??[])add(row);
  return out;
}

// 희석 공시 기록이 최근 180일을 얼마나 덮는지. 빈 날은 '없음'이 아니라 '모름'이다.
// 보충 조회는 받은 날 전날까지, 일별 감시는 그날 18시(KST) 뒤에 마지막으로 조회한 날만 다 본 날로 친다.
// 오늘은 감시 기록이 있으면 본 것으로 친다. 공휴일은 따로 빼지 않아 빈 평일 수가 조금 많게 나올 수 있다.
export async function loadKrxDilutionWatch(root,day,guard=KRX_DILUTION_GUARD){
  if(!validDay(day))return {status:'unknown'};
  const from=addDays(day,-guard.lookbackDays),covered=new Set();
  const backfill=await readBackfill(root);
  if(backfill)for(let d=backfill.from>from?backfill.from:from;d<backfill.to&&d<=day;d=addDays(d,1))covered.add(d);
  let lastCheckedAt=null,dailyDays=0;
  for(const d of (await listDays(join(root,'disclosures'))).filter(d=>d>=from&&d<=day)){
    const state=await readJson(join(root,'disclosures',d+'.json')).catch(()=>null);
    if(state?.version!==1||state.day!==d||state.complete!==true||!Number.isFinite(Date.parse(state.checkedAt)))continue;
    dailyDays++;
    if(!lastCheckedAt||state.checkedAt>lastCheckedAt)lastCheckedAt=state.checkedAt;
    if(d===day||Date.parse(state.checkedAt)>=Date.parse(d+'T09:00:00Z'))covered.add(d);
  }
  let missingWeekdays=0,firstMissing=null,lastMissing=null;
  for(let d=from;d<=day;d=addDays(d,1)){
    const wd=new Date(d+'T00:00:00Z').getUTCDay();
    if(wd===0||wd===6||covered.has(d))continue;
    missingWeekdays++;firstMissing??=d;lastMissing=d;
  }
  const sharesDays=(await listDays(join(root,'shares'))).filter(d=>d<=day).length;
  return {status:!covered.size?'none':missingWeekdays?'partial':'full',from,to:day,missingWeekdays,
    ...(missingWeekdays?{firstMissing,lastMissing}:{}),lastCheckedAt,dailyDays,
    backfill:backfill?{from:backfill.from,to:backfill.to,checkedAt:backfill.checkedAt,count:backfill.filings.length}:null,
    sharesSessions:Math.max(0,Math.min(sharesDays-1,guard.lookbackSessions)),lookbackSessions:guard.lookbackSessions};
}

export async function loadKrxDilutionStates(root,day,symbols,guard=KRX_DILUTION_GUARD){
  if(!validDay(day))return {};
  const folder=join(root,'shares');
  const days=(await listDays(folder)).filter(d=>d<=day).slice(-guard.lookbackSessions-1);
  const snapshots=[];
  for(const d of days){
    const snap=await readJson(join(folder,d+'.json')).catch(()=>null);
    if(snap?.version===1&&snap.day===d&&snap.shares&&typeof snap.shares==='object')snapshots.push(snap);
  }
  const filings=await localFilings(root,day,guard.lookbackDays);
  return Object.fromEntries(symbols.map(symbol=>[symbol,krxDilutionStatus({day,
    history:snapshots.map(s=>({day:s.day,shares:s.shares[symbol],market:s.marketBySymbol?.[symbol]})),
    filings:filings.get(symbol)??[]},guard)]));
}
