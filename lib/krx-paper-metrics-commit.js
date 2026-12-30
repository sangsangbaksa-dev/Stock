// The paper metrics are synthetic. This local commit binds three artifact
// bytes after the writer has completed; it is not a provider attestation.
import {createHash} from 'node:crypto';
import {lstat,open} from 'node:fs/promises';
import {join} from 'node:path';
import {maxKrxHoldings} from '../public/krx-sweep.js';
import {parseKrxPaperWeekEvidence} from '../public/krx-paper-week-evidence.js';
const maxBytes=16*1024;
const hash=/^[a-f0-9]{64}$/;
const money=n=>Number.isSafeInteger(n)&&n>=0;
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const sha=value=>createHash('sha256').update(value).digest('hex');
const bytesOk=value=>value instanceof Uint8Array&&value.byteLength>=2&&value.byteLength<=maxBytes;
export const krxPaperJsonBytes=value=>Buffer.from(JSON.stringify(value)+'\n','utf8');
const bad=()=>Error('invalid-paper-metrics-commit');
const decode=bytes=>{
  if(!bytesOk(bytes))throw bad();
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{throw bad();}
};
export function makeKrxPaperMetricsCommit({finalBytes,metricsBytes}){
  if(!bytesOk(finalBytes)||!bytesOk(metricsBytes))throw bad();
  return {version:1,kind:'krx-paper-metrics-commit',mode:'paper-only',finalSha256:sha(finalBytes),
    metricsSha256:sha(metricsBytes)};
}
function summary(v){
  return exact(v,['markedEquityKrw','maxDrawdownPct','costKrw','fills','paused'])&&
    money(v.markedEquityKrw)&&money(v.costKrw)&&Number.isSafeInteger(v.fills)&&v.fills>=0&&
    Number.isFinite(v.maxDrawdownPct)&&v.maxDrawdownPct>=0&&v.maxDrawdownPct<=100&&v.paused===false&&
    // An untouched paper cash book cannot incur trading costs or drawdown.
    (v.fills!==0||(v.costKrw===0&&v.maxDrawdownPct===0&&v.markedEquityKrw>=10000&&v.markedEquityKrw<=1e12));
}
export function verifyKrxPaperMetricsCommit({commitBytes,finalBytes,metricsBytes,plan,digest,now=new Date()}){
  if(!hash.test(digest)||!Number.isFinite(+now)||!plan||!Array.isArray(plan.days)||plan.days.length!==5||
    !Number.isFinite(plan.expires))throw bad();
  const marker=decode(commitBytes);
  if(!exact(marker,['version','kind','mode','finalSha256','metricsSha256'])||marker.version!==1||
    marker.kind!=='krx-paper-metrics-commit'||marker.mode!=='paper-only'||!bytesOk(finalBytes)||!bytesOk(metricsBytes)||
    sha(finalBytes)!==marker.finalSha256||sha(metricsBytes)!==marker.metricsSha256)throw bad();
  const f=decode(finalBytes);
  if(!exact(f,['digest','status'])||f.digest!==digest)throw bad();
  const status=parseKrxPaperWeekEvidence(f.status,{now:+now});
  const day=plan.days.at(-1),lastClose=new Date(day+'T'+plan.calendar[day].close+':00+09:00').toISOString();
  const completed=Date.parse(status.generatedAt);
  if(status.version!==2||status.state!=='complete'||status.comparisonState!=='complete'||status.verifiedDays!==5||
    status.weekId!==plan.weekId||status.expectedDays.some((d,i)=>d!==plan.days[i])||
    completed<Date.parse(lastClose)||completed>=plan.expires||completed>+now)throw bad();
  const m=decode(metricsBytes);
  if(!exact(m,['version','kind','mode','weekId','sample','latestAligned','strategy','baseline','noLiveOrders'])||
    m.version!==1||m.kind!=='krx-paper-week-metrics'||m.mode!=='paper-only'||m.weekId!==plan.weekId||
    m.sample!=='synthetic'||m.noLiveOrders!==true||!summary(m.strategy)||!summary(m.baseline))throw bad();
  // The complete weekly tape contains exactly one 30-minute frame per
  // declared slot. The fixed book starts in cash and only rebalances once,
  // so it can buy at most ten holdings. Each later strategy rebalance has
  // at most ten preceding holdings plus ten targets, one fill per symbol.
  let frameCount=0;
  for(const date of plan.days){
    const session=plan.calendar?.[date];
    const slots=(Date.parse(date+'T'+session?.close+':00+09:00')-Date.parse(date+'T'+session?.open+':00+09:00'))/1800000;
    if(!Number.isSafeInteger(slots)||slots<1||slots>48)throw bad();
    frameCount+=slots;
  }
  if(m.baseline.fills>maxKrxHoldings||m.strategy.fills>maxKrxHoldings*(2*frameCount-1))throw bad();
  // Both books receive the exact first rebalance; the fixed book never
  // trades again. Extra strategy fills and costs can only increase.
  if(m.baseline.fills>m.strategy.fills||m.baseline.costKrw>m.strategy.costKrw)throw bad();
  // Without additional strategy fills the portfolios remain identical after
  // their common first rebalance. Costs, equity and aligned risk cannot diverge.
  if(m.baseline.fills===m.strategy.fills&&(m.baseline.costKrw!==m.strategy.costKrw||
    m.baseline.markedEquityKrw!==m.strategy.markedEquityKrw||
    Math.abs(m.baseline.maxDrawdownPct-m.strategy.maxDrawdownPct)>1e-10))throw bad();
  // An untouched baseline is also a known common initial-capital anchor.
  // The producer's equity peak includes initial cash, so a terminal loss
  // necessarily bounds the maximum drawdown (up to floating-point roundoff).
  if(m.baseline.fills===0){
    const initial=m.baseline.markedEquityKrw;
    const lower=Math.max(0,1-m.strategy.markedEquityKrw/initial)*100;
    if(m.strategy.maxDrawdownPct+1e-10<lower)throw bad();
  }
  const a=m.latestAligned;
  if(!exact(a,['at','strategyKrw','baselineKrw','differenceKrw','strategyCostKrw','baselineCostKrw'])||
    a.at!==lastClose||a.strategyKrw!==m.strategy.markedEquityKrw||a.baselineKrw!==m.baseline.markedEquityKrw||
    a.differenceKrw!==a.strategyKrw-a.baselineKrw||a.strategyCostKrw!==m.strategy.costKrw||
    a.baselineCostKrw!==m.baseline.costKrw)throw bad();
  return m;
}

async function readRegular(path){
  let fd;
  try{
    const info=await lstat(path);
    if(!info.isFile()||info.nlink!==1||info.size<2||info.size>maxBytes)throw bad();
    fd=await open(path,'r');
    const current=await fd.stat();
    if(!current.isFile()||current.nlink!==1||current.dev!==info.dev||current.ino!==info.ino||current.size!==info.size)throw bad();
    const out=Buffer.alloc(info.size+1);
    let count=0;
    while(count<out.length){
      const {bytesRead}=await fd.read(out,count,out.length-count,count);
      if(!bytesRead)break;
      count+=bytesRead;
    }
    if(count!==info.size)throw bad();
    return out.subarray(0,count);
  }finally{await fd?.close();}
}
export async function readCommittedKrxPaperMetrics(root,{plan,digest,now=new Date()}){
  if(typeof plan?.weekId!=='string'||!/^[a-z0-9][a-z0-9-]{0,47}$/.test(plan.weekId))throw bad();
  const paper=join(root,'paper-weeks'),folder=join(paper,plan.weekId);
  if(!(await lstat(paper)).isDirectory()||!(await lstat(folder)).isDirectory())throw bad();
  const finalPath=join(folder,'final.json');
  // The writer emits final.json last: orphan metrics or a marker alone are never readable.
  const finalBytes=await readRegular(finalPath);
  const commitBytes=await readRegular(join(folder,'paper-week-metrics-commit.json'));
  const metricsBytes=await readRegular(join(folder,'paper-week-metrics.json'));
  return verifyKrxPaperMetricsCommit({finalBytes,commitBytes,metricsBytes,plan,digest,now});
}
