import {randomUUID} from 'node:crypto';
import {lstat,mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

const defaultGreeting='어서 와요. 마켓 데스크 사무실입니다.';
export const officePresenceFolder=events=>join(dirname(events),'office-presence');
const cooldownMs=5*60*1000;
const kstDay=at=>new Date(at+9*60*60*1000).toISOString().slice(0,10);
const boundedMessage=value=>typeof value==='string'&&value.trim()&&value.length<=160&&
  !/[\u0000-\u001f\u007f]/u.test(value);
const cleanReceipt=row=>{
  const at=Date.parse(row?.at);
  return row?.schema===1&&row.kind==='office-lobby-arrival'&&Number.isFinite(at)&&row.at===new Date(at).toISOString()&&
    ['local','haiku'].includes(row.source)&&boundedMessage(row.message)
    ?{schema:1,kind:'office-lobby-arrival',at:row.at,source:row.source,message:row.message}:null;
};

const fileFor=folder=>join(folder,'last-arrival.json');
export async function readOfficePresenceReceipt(folder,{strict=false}={}){
  const invalid=()=>{if(strict)throw new Error("Invalid arrival receipt");return null;};
  try{
    const dir=await lstat(folder);
    if(!dir.isDirectory()||dir.isSymbolicLink())return invalid();
    const path=fileFor(folder),info=await lstat(path);
    if(!info.isFile()||info.nlink!==1||info.size>4096)return invalid();
    const raw=await readFile(path);
    if(raw.byteLength>4096)return invalid();
    return cleanReceipt(JSON.parse(raw.toString('utf8')))??invalid();
  }catch(error){if(strict&&error?.code!=='ENOENT')throw error;return null;}
}
async function writeReceipt(folder,receipt){
  const destination=fileFor(folder),temporary=destination+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(temporary,JSON.stringify(receipt)+'\n',{mode:0o600,flag:'wx'});
    await rename(temporary,destination);
  }finally{await rm(temporary,{force:true});}
}
async function reserveHaikuDay(folder,at){
  // A lost response or a process restart is not permission to pay for a retry.
  const path=join(folder,kstDay(at)+'-haiku-attempt');
  try{await writeFile(path,'reserved\n',{mode:0o600,flag:'wx'});return true;}
  catch(error){if(error.code==='EEXIST')return false;throw error;}
}
const requestDefault=async opts=>(await import('./office-haiku-client.js')).requestOfficeHaikuGreeting(opts);

export function createOfficePresence({folder,mode='off',apiKey,clock=()=>new Date(),requestGreeting=requestDefault}={}){
  const enabled=typeof folder==='string'&&!!folder&&['local','haiku'].includes(mode);
  let inFlight=false,sessionArrival=-Infinity;
  return {enabled,async arrive(){
    if(!enabled)return {state:'disabled'};
    if(inFlight)return {state:'cooldown'};
    inFlight=true;
    try{
      const at=+clock();
      if(!Number.isSafeInteger(at)||at<0||at>8_000_000_000_000_000)return {state:'disabled'};
      await mkdir(folder,{recursive:true,mode:0o700});
      const dir=await lstat(folder);
      if(!dir.isDirectory()||dir.isSymbolicLink())return {state:'disabled'};
      // Only confirmed absence permits a fresh first entry after restart.
      const last=await readOfficePresenceReceipt(folder,{strict:true});
      // Fail closed on a backward/rapid repeat, including a later process.
      const previous=Math.max(sessionArrival,last?Date.parse(last.at):-Infinity);
      if(at-previous<cooldownMs)return {state:'cooldown'};
      const local={schema:1,kind:'office-lobby-arrival',at:new Date(at).toISOString(),source:'local',message:defaultGreeting};
      // Desktop can observe the verified entrance before a provider responds.
      await writeReceipt(folder,local);
      // Only a committed arrival starts the cooldown; inFlight covers concurrent writes.
      sessionArrival=at;
      if(mode==='haiku'&&typeof apiKey==='string'&&apiKey.trim()&&await reserveHaikuDay(folder,at)){
        const response=await Promise.resolve().then(()=>requestGreeting({enabled:true,apiKey})).catch(()=>null);
        if(response?.status==='ok'&&boundedMessage(response.greeting)){
          const message=response.greeting.trim();
          try{
            await writeReceipt(folder,{...local,source:'haiku',message});
            return {state:'greeted',message};
          }catch{/* Preserve the local receipt and do not retry Haiku. */}
        }
      }
      return {state:'local',message:defaultGreeting};
    }catch{return {state:'disabled'};}
    finally{inFlight=false;}
  }};
}

export async function readOfficePresenceEvent(req){
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??''))return {status:415};
  if(Number(req.headers['content-length'])>128){req.resume();return {status:413};}
  let bytes=0;
  const chunks=[];
  try{
    for await(const chunk of req.iterator({destroyOnReturn:false})){
      bytes+=chunk.length;
      if(bytes>128){req.resume();return {status:413};}
      chunks.push(chunk);
    }
    const object=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    return object&&Object.keys(object).length===1&&object.event==='lobby-enter'?{status:200}:{status:400};
  }catch{return {status:400};}
}
