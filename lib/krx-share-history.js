import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {KRX_DILUTION_GUARD,krxDilutionStatus} from '../public/krx-dilution-guard.js';

// 하루 한 번 KIS 마스터의 상장주식수를 로컬에 남겨 신주 상장을 날짜별 비율로 찾는다.
// 외부로 보내지 않고 모델 입력에도 넣지 않는다. 계좌 정보는 없다.
const dayFormat=/^\d{4}-\d{2}-\d{2}$/;
const fileFormat=/^(\d{4}-\d{2}-\d{2})\.json$/;
const symbolFormat=/^[0-9A-Z]{6}$/;

async function readJson(file){
  try{return JSON.parse(await readFile(file,'utf8'));}catch(err){if(err.code==='ENOENT')return null;throw err;}
}
async function listDays(folder){
  try{return (await readdir(folder)).map(name=>name.match(fileFormat)?.[1]).filter(Boolean).sort();}
  catch(err){if(err.code==='ENOENT')return [];throw err;}
}

// dates: {KOSPI:'YYYY-MM-DD',...}. 시장별 기준일이 다르면 하루 값으로 섞지 않는다.
export async function saveKrxShareSnapshot(root,dates,listings){
  const days=[...new Set(Object.values(dates??{}))];
  if(days.length!==1||!dayFormat.test(days[0]))return null;
  const shares={};
  for(const row of listings??[]){
    if(symbolFormat.test(row?.symbol??'')&&Number.isSafeInteger(row.listedShares)&&row.listedShares>0)
      shares[row.symbol]=row.listedShares;
  }
  if(!Object.keys(shares).length)return null;
  const folder=join(root,'shares');
  await mkdir(folder,{recursive:true,mode:0o700});
  const file=join(folder,days[0]+'.json'),tmp=file+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(tmp,JSON.stringify({version:1,day:days[0],source:'한국투자증권 종목 마스터',shares})+'\n',{mode:0o600});
    await rename(tmp,file);
  }finally{await rm(tmp,{force:true});}
  return file;
}

// 로컬 OpenDART 일별 기록(kr:events)에서 이 종목의 공시 제목만 모은다. 원문은 읽지 않는다.
async function localFilings(root,day,lookbackDays){
  const folder=join(root,'disclosures'),from=new Date(Date.parse(day+'T00:00:00Z')-lookbackDays*864e5).toISOString().slice(0,10);
  const out=new Map();
  for(const d of (await listDays(folder)).filter(d=>d>=from&&d<=day)){
    const state=await readJson(join(folder,d+'.json')).catch(()=>null);
    for(const row of [...(state?.currentMaterial??[]),...(state?.alerts??[])]){
      if(!symbolFormat.test(row?.symbol??'')||typeof row.title!=='string'||!dayFormat.test(row.publishedDate??''))continue;
      const list=out.get(row.symbol)??[];
      if(!list.some(f=>f.filingId===row.filingId))list.push({filingId:row.filingId,publishedDate:row.publishedDate,title:row.title});
      out.set(row.symbol,list);
    }
  }
  return out;
}

export async function loadKrxDilutionStates(root,day,symbols,guard=KRX_DILUTION_GUARD){
  if(!dayFormat.test(day??''))return {};
  const folder=join(root,'shares');
  const days=(await listDays(folder)).filter(d=>d<=day).slice(-guard.lookbackSessions-1);
  const snapshots=[];
  for(const d of days){
    const snap=await readJson(join(folder,d+'.json')).catch(()=>null);
    if(snap?.version===1&&snap.day===d&&snap.shares&&typeof snap.shares==='object')snapshots.push(snap);
  }
  const filings=await localFilings(root,day,guard.lookbackDays);
  return Object.fromEntries(symbols.map(symbol=>[symbol,krxDilutionStatus({day,
    history:snapshots.map(s=>({day:s.day,shares:s.shares[symbol]})),
    filings:filings.get(symbol)??[]},guard)]));
}
