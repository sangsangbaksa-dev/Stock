import {createHash,randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {normaliseKrxDispatchRecord,requestedKrxModels} from '../public/krx-dispatch-record.js';

export const krxWatchPacketProof=(dispatchId,packetHash)=>createHash('sha256')
  .update('krx-watch-scope/v2\0'+dispatchId+':'+packetHash,'utf8').digest('hex');
const digest=value=>createHash('sha256').update(JSON.stringify(value),'utf8').digest('hex');
const shape=(obj,keys,transform)=>Object.fromEntries(Object.entries(obj||{})
  .filter(([key])=>keys.includes(key)).map(([key,value])=>[key,transform(value,key)]));
const list=(value,one)=>Array.isArray(value)?value.map(one):undefined;
const scalar=(value,redact)=>typeof value==='string'?redact(value):
  typeof value==='number'||typeof value==='boolean'||value===null?value:undefined;

function memoRedactor(prompt) {
  const memo=typeof prompt.operatorMemo==='string'?prompt.operatorMemo.trim():'';
  return value=>memo&&value.includes(memo)?value.replaceAll(memo,'[운용 메모 제외]'):value;
}

function safePrompt(prompt,redact) {
  const fields=(obj,keys)=>shape(obj,keys,value=>scalar(value,redact));
  // No operator memo, holdings/portfolio risk context, prior notes, broker
  // metadata or unknown future attributes are included in the digest input.
  return shape(prompt,['task','length','rows'],(value,key)=>key!=='rows'?scalar(value,redact):list(value,row=>
    shape(row,['symbol','bars','move','priceShock','volume','trigger','news','dayClose','costBps'],(v,k)=>{
      if(k==='bars') return list(v,bar=>fields(bar,['t','o','h','l','c','v']));
      if(k==='dayClose') return list(v,price=>scalar(price,redact));
      if(k==='news') return list(v,item=>fields(item,['evidenceId','headline','at','source']));
      if(k==='volume') return v==null?v:fields(v,['scope','slot','samples','percent']);
      if(k==='priceShock') return v==null?v:fields(v,['kind','at','move','anchorAt','carried','openAt',
        'previousSessionDate','openingPrice','previousClose']);
      return scalar(v,redact);
    })));
}

function safeReply(reply,redact) {
  if(!Array.isArray(reply)) throw Error('자동 응답 형식 오류');
  return reply.map(item=>{
    if(!item||typeof item.symbol!=='string'||!['thesis','risk','invalidation'].every(key=>typeof item[key]==='string')) {
      throw Error('자동 응답 형식 오류');
    }
    const clean=value=>redact(value.trim()).slice(0,200);
    return {symbol:item.symbol,thesis:clean(item.thesis),risk:clean(item.risk),invalidation:clean(item.invalidation)};
  });
}

export function beginKrxDispatchProvenance(requestedModel,prompt,{wall=Date.now,monotonic=()=>performance.now()}={}) {
  if(!requestedKrxModels.includes(requestedModel)) throw Error('자동 모델 ID 오류');
  // Opaque local correlation, independent of account, symbols, source content, and clock.
  const dispatchId=randomBytes(16).toString('hex');
  const redact=memoRedactor(prompt);
  const promptSha256=digest(safePrompt(prompt,redact));
  const startedAt=new Date(wall()).toISOString();
  const before=monotonic();
  let completed=false;
  return Object.freeze({complete(reply){
    if(completed) throw Error('이미 완료한 요청 기록입니다.');
    completed=true;
    const elapsedMs=Math.max(0,Math.round(monotonic()-before));
    const finishedAt=new Date(wall()).toISOString();
    const clean=safeReply(reply,redact);
    const record=normaliseKrxDispatchRecord({version:2,kind:'krx-auto-dispatch',dispatchId,requestedModel,
      startedAt,finishedAt,elapsedMs,responseCount:clean.length,promptSha256,replySha256:digest(clean)});
    if(!record) throw Error('자동 모델 요청 기록 오류');
    return Object.freeze(record);
  }});
}
