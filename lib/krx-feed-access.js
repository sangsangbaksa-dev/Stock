import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {seoulDay} from './krx-universe.js';

// This file records the operator's verified source authorization, not credentials
// or proof issued by the provider. A reachable endpoint does not grant permission.
export async function hasKrxFeedAccess(root,now=new Date(),{forModel=false}={}){
  const path=join(root,'feed-access.json');
  try{
    const info=await lstat(path);
    if(!info.isFile()||info.size<1||info.size>2048)return false;
    const record=JSON.parse(await readFile(path,'utf8'));
    return krxFeedRecordAllows(record,now,{forModel});
  }catch{return false;}
}

export function krxFeedRecordAllows(record,now,{forModel=false}={}){
  if(!record||Object.keys(record).sort().join(',')!=='authorizationRef,claudeUseApproved,provider,scope,validThrough,version'||
    record.version!==1||typeof record.claudeUseApproved!=='boolean'||(forModel&&!record.claudeUseApproved)||record.provider!=='naver-stock'||
    record.scope!=='automated-quotes-and-news-analysis'||
    typeof record.authorizationRef!=='string'||record.authorizationRef.trim()!==record.authorizationRef||
    record.authorizationRef.length<3||record.authorizationRef.length>160||
    /[\u0000-\u001f\u007f]/.test(record.authorizationRef)||
    typeof record.validThrough!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(record.validThrough))return false;
  const expires=Date.parse(record.validThrough+'T00:00:00.000Z');
  return Number.isFinite(expires)&&new Date(expires).toISOString().slice(0,10)===record.validThrough&&
    seoulDay(now)<=record.validThrough;
}

// 왜 막혔는지, 곧 끝나는지를 사람에게 알려 준다. 허용 여부는 위 함수만 정하고 허가 참조 번호는 내보내지 않는다.
export async function krxFeedAccessNotice(root,now=new Date()){
  const file='.market-desk/kr/feed-access.json',guide=' docs/krx-windows-automation.md의 "실데이터를 켜기 전"을 확인하세요.';
  let end=null;
  try{
    const record=JSON.parse(await readFile(join(root,'feed-access.json'),'utf8'));
    if(/^\d{4}-\d{2}-\d{2}$/.test(record?.validThrough))end=record.validThrough;
  }catch(error){
    if(error.code==='ENOENT')return {state:'missing',message:'시세원 이용 허가 기록('+file+')이 없어 시세를 조회하지 않아요.'+guide};
  }
  const today=seoulDay(now);
  if(end!==null&&end<today)return {state:'expired',message:'시세원 이용 허가가 '+end+'에 끝나 시세를 조회하지 않아요. 허가를 다시 확인한 뒤 기록을 고치세요.'};
  if(!await hasKrxFeedAccess(root,now))return {state:'invalid',message:'시세원 이용 허가 기록('+file+')의 형식이 맞지 않아 시세를 조회하지 않아요.'+guide};
  return end<=seoulDay(new Date(+now+14*86400000))?
    {state:'ending',message:'시세원 이용 허가가 '+end+'에 끝나요. 그 뒤로는 조회가 멈추니 허가를 미리 확인하세요.'}:null;
}
