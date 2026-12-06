import {lstat,link,mkdir,open,readdir,rm,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {commandRevision} from './command-apply-format.js';
import {krxBarMs} from '../public/trade-case.js';
import {normaliseKrxDispatchRecord} from '../public/krx-dispatch-record.js';

const subdir='shared-command-responses';
const filename=slot=>'slot-'+slot+'.json';
const days=7;
const maxBytes=1024;
const keys=['version','kind','slot','revision','dispatchId','respondedAt','responseCount','memoIncluded'];
function responseRecord(v){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(key=>!Object.hasOwn(v,key))||
    v.version!==1||v.kind!=='krx-shared-command-response'||!Number.isSafeInteger(v.slot)||v.slot<1||
    !commandRevision(v.revision)||typeof v.dispatchId!=='string'||!/^[a-f0-9]{32}$/.test(v.dispatchId)||
    !Number.isSafeInteger(v.responseCount)||v.responseCount<0||v.responseCount>20||typeof v.memoIncluded!=='boolean'||
    typeof v.respondedAt!=='string'||!Number.isFinite(Date.parse(v.respondedAt))||
    new Date(v.respondedAt).toISOString()!==v.respondedAt||
    ![v.slot,v.slot+1].includes(Math.floor(Date.parse(v.respondedAt)/krxBarMs)))return null;
  return Object.fromEntries(keys.map(key=>[key,v[key]]));
}

export async function saveKrxSharedResponse(folder,{slot,instruction,trace}){
  const accepted=normaliseKrxDispatchRecord(trace);
  const record=accepted&&Math.floor(Date.parse(accepted.startedAt)/krxBarMs)===slot&&responseRecord({version:1,kind:'krx-shared-command-response',
    slot,revision:instruction?.revision,dispatchId:accepted.dispatchId,respondedAt:accepted.finishedAt,
    responseCount:accepted.responseCount,memoIncluded:instruction?.memoIncluded});
  if(!record)return false;
  const dir=join(folder,subdir),target=join(dir,filename(record.slot));
  const temp=join(dir,'.'+randomUUID()+'.tmp');
  try{
    await mkdir(dir,{recursive:true,mode:0o700});
    if(!(await lstat(dir)).isDirectory())return false;
    await writeFile(temp,JSON.stringify(record)+'\n',{mode:0o600,flag:'wx'});
    // Link a complete staged file into the slot. Never replace evidence from another writer.
    await link(temp,target);
    return true;
  }catch{return false;}
  finally{await rm(temp,{force:true}).catch(()=>{});}
}

export async function readKrxLatestSharedResponse(folder,now=new Date()){
  const dir=join(folder,subdir);
  let handle,expectedEntry=false;
  try {
    if(!(await lstat(dir)).isDirectory())return {state:'unavailable'};
    const files=await readdir(dir,{withFileTypes:true});
    const current=Math.floor(+now/krxBarMs);
    if(!Number.isSafeInteger(current))return {state:'unavailable'};
    const latest=files.map(entry=>{
      const match=/^slot-([1-9]\d{0,9})\.json$/.exec(entry.name);
      return match?{entry,slot:Number(match[1])}:null;
    }).filter(x=>x&&x.slot<=current&&x.slot>=current-days*48)
      .reduce((best,row)=>!best||row.slot>best.slot?row:best,null);
    if(!latest)return {state:'none-recent',windowDays:days};
    expectedEntry=true;
    if(!latest.entry.isFile())return {state:'unavailable'};
    const path=join(dir,latest.entry.name),hint=await lstat(path);
    if(!hint.isFile()||hint.size<2||hint.size>maxBytes)return {state:'unavailable'};
    handle=await open(path,'r');
    const actual=await handle.stat();
    if(!actual.isFile()||actual.dev!==hint.dev||actual.ino!==hint.ino||actual.size!==hint.size)return {state:'unavailable'};
    const buf=Buffer.alloc(maxBytes+1),{bytesRead}=await handle.read(buf,0,buf.length,0);
    if(bytesRead!==actual.size)return {state:'unavailable'};
    const record=responseRecord(JSON.parse(buf.subarray(0,bytesRead).toString('utf8')));
    return record?.slot===latest.slot&&Date.parse(record.respondedAt)<=+now
      ?{state:'stored-response',record}:{state:'unavailable'};
  }catch(error){
    return error.code==='ENOENT'&&!expectedEntry?{state:'none-recent',windowDays:days}:{state:'unavailable'};
  }finally{await handle?.close().catch(()=>{});}
}
