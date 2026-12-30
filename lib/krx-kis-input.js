import {join} from 'node:path';
import {decodeKrxAutoBytes,krxAutoReceiptLimit,readKrxAutoBytes} from './krx-auto-file.js';
import {krxFeedRecordAllows} from './krx-feed-access.js';
import {krxOperatingCalendar} from './krx-market-calendar.js';

const observation=['observationOnly','ruleBased','engine','ruleReport','modelReview','dispatchId','reviewScope','dispatchTrace'];
export const hasObservationFields=data=>observation.some(key=>Object.hasOwn(data,key));

// JSON.parse keeps the last version of a repeated key. In a valid document each
// key token must survive parsing, even in nested objects and escaped spellings.
export function parseKisJson(raw){
  if(typeof raw!=='string')throw Error('Invalid JSON input');
  const value=JSON.parse(raw);
  let remaining=0;
  for(const token of raw.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/gu))if(token[1])remaining++;
  const pending=[value];
  while(pending.length){
    const current=pending.pop();
    if(current===null||typeof current!=='object')continue;
    if(!Array.isArray(current))remaining-=Object.keys(current).length;
    for(const item of Object.values(current))if(item&&typeof item==='object')pending.push(item);
  }
  if(remaining!==0)throw Error('Duplicate JSON key');
  return value;
}

// Bound the decoded body even for chunked or compressed replies. Callers only
// report a fixed stage name, never a response, URL or parsing error.
export async function readKisResponse(response,url){
  const maxBytes=512*1024;
  function check(ok){if(!ok)throw Error('Invalid KIS response');}
  try{
    check(response.status===200&&!response.redirected&&(!response.url||response.url===url.href)&&
      /^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''));
    const length=response.headers.get('content-length');
    check(length===null||/^\d{1,19}$/.test(length)&&Number(length)<=maxBytes);
  }catch(error){
    await response.body?.cancel().catch(()=>{});
    throw error;
  }
  const chunks=[];
  let size=0;
  for await(const bytes of response.body){
    size+=bytes.byteLength;
    check(size<=maxBytes);
    chunks.push(bytes);
  }
  const body=parseKisJson(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  check(body&&typeof body==='object'&&!Array.isArray(body));
  return body;
}

export async function readKisCalendar(folder){
  const raw=decodeKrxAutoBytes(await readKrxAutoBytes(join(folder,'calendar.json'),krxAutoReceiptLimit));
  const local=raw===undefined?{}:parseKisJson(raw);
  if(local&&Object.hasOwn(local,'synthetic'))throw Error('Invalid calendar');
  return krxOperatingCalendar(local);
}

// Existing scanner decisions rely on a separate local quotes/news permission.
// A stale packet must not carry that permission forward after revocation.
export async function readKisSourcePermission(folder,now){
  const bytes=await readKrxAutoBytes(join(folder,'feed-access.json'),krxAutoReceiptLimit);
  if(!bytes||bytes.length>2048)throw Error('Source unavailable');
  const record=parseKisJson(decodeKrxAutoBytes(bytes));
  if(!krxFeedRecordAllows(record,now)||/[<>]/.test(record.authorizationRef))throw Error('Source unavailable');
  return record;
}
