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
    if(!record||Object.keys(record).sort().join(',')!=='authorizationRef,claudeUseApproved,provider,scope,validThrough,version'||
      record.version!==1||typeof record.claudeUseApproved!=='boolean'||(forModel&&!record.claudeUseApproved)||record.provider!=='naver-stock'||
      record.scope!=='automated-quotes-and-news-analysis'||
      typeof record.authorizationRef!=='string'||record.authorizationRef.trim()!==record.authorizationRef||
      record.authorizationRef.length<3||record.authorizationRef.length>160||
      /[\u0000-\u001f\u007f]/.test(record.authorizationRef)||
      !/^\d{4}-\d{2}-\d{2}$/.test(record.validThrough))return false;
    const expires=Date.parse(record.validThrough+'T00:00:00.000Z');
    return Number.isFinite(expires)&&new Date(expires).toISOString().slice(0,10)===record.validThrough&&
      seoulDay(now)<=record.validThrough;
  }catch{return false;}
}
