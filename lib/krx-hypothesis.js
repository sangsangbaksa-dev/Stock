import {lstat,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {krxBarMs} from '../public/trade-case.js';
import {krxPaperTime} from '../public/krx-paper-execution.js';

const dayMs=86400000;
const maxAge=7*dayMs;
const symbolOk=value=>typeof value==='string'&&/^[0-9A-Z]{6}$/.test(value)&&/\d/.test(value);
const clean=value=>typeof value==='string'?value.normalize('NFKC').replace(/\s+/g,' ').trim().slice(0,200):'';
const sign={미만:'lt',이하:'lte',초과:'gt',이상:'gte'};
const testPrice={lt:(a,b)=>a<b,lte:(a,b)=>a<=b,gt:(a,b)=>a>b,gte:(a,b)=>a>=b};

export function parseInvalidationPrice(input) {
  const s=clean(input);
  const hit=/^(?:30분(?:봉)?\s*)?(?:종가|완료\s*봉\s*종가)\s*(?:(?:가|는)\s*)?(\d{1,8}|\d{1,3}(?:,\d{3}){1,2})\s*(만\s*)?원\s*(미만|이하|초과|이상)(?:\s*(?:이면|일\s*때|시)(?:\s*(?:가설\s*)?(?:폐기|무효|보류))?)?\s*[.!]?$/.exec(s);
  if (!hit) return null;
  const threshold=Number(hit[1].replace(/,/g,''))*(hit[2]?10000:1);
  return Number.isSafeInteger(threshold)&&threshold>0&&threshold<=1e7 ? {operator:sign[hit[3]],threshold}:null;
}

function priorObservation(snapshot,now) {
  if(snapshot?.version!==1||snapshot?.market!=='KRX'||snapshot?.state!=='complete'||
    snapshot.observationOnly!==true||snapshot.engine==='local-rules'||!Array.isArray(snapshot.rows)||
    snapshot.rows.length<1||snapshot.rows.length>20) return [];
  const at=krxPaperTime(snapshot.checkedAt);
  if(!(now>at&&now-at<=maxAge))return [];
  const seen=new Set(), observations=[];
  for(const row of snapshot.rows){
    const {symbol}=row??{};
    if(!symbolOk(symbol)||seen.has(symbol))return [];
    seen.add(symbol);
    if(!Array.isArray(row.arguments)||!row.arguments.some(a=>a?.side==='자동 관찰의 반대 근거'&&clean(a.note)))continue;
    const thesis=clean(row.reason),invalidation=clean(row.invalidate);
    if(thesis&&invalidation)observations.push({symbol,sourceAt:new Date(at).toISOString(),thesis,invalidation});
  }
  return observations;
}

export function priorHypotheses(snapshots,packet,now=new Date(packet?.draft?.checkedAt)) {
  const checkedAt=krxPaperTime(packet?.draft?.checkedAt);
  if (!(Number.isFinite(checkedAt)&&+now>=checkedAt&&+now-checkedAt<krxBarMs)||
    packet?.draft?.market!=='KRX'||!Array.isArray(packet.draft.rows)||!Array.isArray(packet.facts)) return {};
  const fresh=new Map(packet.draft.rows.map(row=>[row.symbol,row.quoteAt]));
  const facts=new Map(packet.facts.map(row=>[row.symbol,row]));
  const previous=new Map();
  for(const snapshot of Array.isArray(snapshots)?snapshots:[]) for(const row of priorObservation(snapshot,checkedAt)){
    if(!fresh.has(row.symbol))continue;
    const old=previous.get(row.symbol);
    if(!old||row.sourceAt>old.sourceAt)previous.set(row.symbol,{...row,conflicting:false});
    else if(row.sourceAt===old.sourceAt&&(row.thesis!==old.thesis||row.invalidation!==old.invalidation))old.conflicting=true;

  }
  const output={};
  for(const [symbol,{sourceAt,thesis,invalidation,conflicting}] of previous) {
    if(conflicting)continue; // neither an arbitrary copy nor an older fallback is verified
    const rule=parseInvalidationPrice(invalidation), fact=facts.get(symbol);
    const last=Array.isArray(fact?.bars)?fact.bars.at(-1):null;
    const close=last?.c,barAt=krxPaperTime(last?.t),quoteAt=krxPaperTime(fresh.get(symbol));
    const usable=fact?.fresh===true&&quoteAt===barAt+krxBarMs&&checkedAt>=quoteAt&&
      checkedAt-quoteAt<krxBarMs&&quoteAt>krxPaperTime(sourceAt)&&Number.isFinite(close)&&close>0&&close<=1e7;
    const status=!rule?'manual-review':!usable?'unverified':
      testPrice[rule.operator](close,rule.threshold)?'met':'not-met';
    output[symbol]={sourceAt,thesis,invalidation,status,...(rule?{rule}:{}),
      ...(rule&&usable?{observedAt:new Date(quoteAt).toISOString(),observedClose:close}:{})};
  }
  return output;
}

const safeEntries=async folder=>readdir(folder,{withFileTypes:true}).catch(error=>{
  if(error.code==='ENOENT')return [];
  throw error;
});

export async function loadPriorHypotheses(root,packet,now=new Date(packet?.draft?.checkedAt)) {
  // Read only recognized auto-watch artifacts from the preceding seven days. An invalid
  // optional record cannot turn a signal into an action or block the current market check.
  if(!Number.isFinite(+now))return {};
  const maxDay=new Date(+now+9*3600000).toISOString().slice(0,10);
  const minDay=new Date(+now-maxAge+9*3600000).toISOString().slice(0,10);
  const directories=(await safeEntries(root)).filter(e=>e.isDirectory()&&/^\d{4}-\d{2}-\d{2}$/.test(e.name)&&e.name>=minDay&&e.name<=maxDay)
    .map(e=>e.name).sort().reverse().slice(0,8);
  const snapshots=[];
  for(const day of directories){
    const dir=join(root,day);
    const files=(await safeEntries(dir)).filter(e=>e.isFile()&&/^\d{4,12}(?:Z)?\.watch\.json$/.test(e.name))
      .map(e=>e.name).sort().reverse().slice(0,14);
    for(const file of files){
      const path=join(dir,file);
      try{
        const info=await lstat(path);
        if(info.isFile()&&info.size>0&&info.size<=256*1024) snapshots.push(JSON.parse(await readFile(path,'utf8')));
      }catch(error){
        if(!['ENOENT','EISDIR'].includes(error.code)&&!(error instanceof SyntaxError))throw error;
      }
    }
  }
  return priorHypotheses(snapshots,packet,now);
}

// Used by the model payload builder. Re-derive any price rule from the constrained
// text and verify an asserted observation is consistent before passing it on.
export function modelPriorHypothesis(value,checkedAt,{fact,quoteAt}={}) {
  const at=krxPaperTime(value?.sourceAt),checked=krxPaperTime(checkedAt),thesis=clean(value?.thesis),invalidation=clean(value?.invalidation);
  if(!(checked>at&&checked-at<=maxAge)||!thesis||!invalidation)return null;
  const sourceAt=new Date(at).toISOString(),rule=parseInvalidationPrice(invalidation);
  if(!rule)return {sourceAt,thesis,invalidation,status:'manual-review'};
  const last=Array.isArray(fact?.bars)?fact.bars.at(-1):null;
  const observed=krxPaperTime(quoteAt),close=last?.c;
  const verified=fact?.fresh===true&&observed===krxPaperTime(last?.t)+krxBarMs&&
    observed>at&&checked>=observed&&checked-observed<krxBarMs&&Number.isFinite(close)&&close>0&&close<=1e7;
  return {sourceAt,thesis,invalidation,rule,status:!verified?'unverified':testPrice[rule.operator](close,rule.threshold)?'met':'not-met',
    ...(verified?{observedAt:new Date(observed).toISOString(),observedClose:close}:{})};
}
