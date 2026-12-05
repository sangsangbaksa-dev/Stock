import {createHash,randomUUID} from 'node:crypto';
import {link,lstat,mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readKrxPaperWeekEntryProof} from './krx-paper-week-entry-proof.js';
import {replayKrxBasket,validateKrxPaperReplayInput} from './krx-paper-replay.js';
import {krxPaperTime as time,krxReplaySession} from '../public/krx-paper-execution.js';
const DAY=86400000;
const iso=n=>new Date(n).toISOString();
const json=x=>JSON.stringify(x);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const date=d=>typeof d==='string'&&/^20\d{2}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&iso(Date.parse(d)).slice(0,10)===d;
const stamp=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&iso(Date.parse(s))===s;
const dayAt=at=>iso(at+9*3600000).slice(0,10);
const slug=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,47}$/.test(s);
const clock=s=>typeof s==='string'&&/^([01]\d|2[0-3]):(00|30)$/.test(s);
export function validateKrxPaperWeekPlan(raw){
  if(!exact(raw,['version','kind','weekId','calendar','expiresAt','evidenceDirectory'])||raw.version!==1||
    raw.kind!=='krx-paper-week-plan'||!slug(raw.weekId)||!slug(raw.evidenceDirectory)||
    !stamp(raw.expiresAt)||!raw.calendar||typeof raw.calendar!=='object'||Array.isArray(raw.calendar))throw Error('invalid-plan');
  const days=Object.keys(raw.calendar).sort();
  if(days.length!==5||days.some(d=>!date(d)||[0,6].includes(new Date(d).getUTCDay()))||
    Date.parse(days[4])-Date.parse(days[0])>=21*DAY)throw Error('invalid-calendar');
  const calendar={};
  for(const d of days){
    const entry=raw.calendar[d];
    if(!exact(entry,['open','close'])||!clock(entry.open)||!clock(entry.close)||entry.open>=entry.close||
      !krxReplaySession(Date.parse(d+'T12:00:00+09:00'),{[d]:entry}))throw Error('invalid-session');
    calendar[d]={open:entry.open,close:entry.close};
  }
  const end=Date.parse(days[4]+'T'+calendar[days[4]].close+':00+09:00'),expires=Date.parse(raw.expiresAt);
  if(expires<=end||expires>end+7*DAY)throw Error('invalid-deadline');
  return {...raw,calendar,days,expires};
}
const close=(plan,day)=>Date.parse(day+'T'+plan.calendar[day].close+':00+09:00');
export async function readKrxPaperWeekFile(path,max=8*1024*1024,expectedSha=null){
  const stat=await lstat(path);
  if(!stat.isFile()||stat.size<1||stat.size>max)throw Error('invalid-file');
  const raw=await readFile(path);
  if(raw.length>max||raw.length<1)throw Error('invalid-file');
  if(expectedSha!==null&&(!/^[a-f0-9]{64}$/.test(expectedSha)||
    createHash('sha256').update(raw).digest('hex')!==expectedSha))throw Error('manifest-mismatch');
  // Windows may add a UTF-8 BOM before registration. Hash the original bytes
  // above; ignore a single leading BOM only for the JSON parser.
  return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
}
async function writeAtomic(path,value){
  const tmp=path+'.'+randomUUID()+'.tmp';
  try {await writeFile(tmp,json(value)+'\n',{mode:0o600,flag:'wx'});await rename(tmp,path);}
  finally {await rm(tmp,{force:true});}
}
const replayKeys=['initialKrw','feeBps','slippageBps','sellTaxBps','participationBps','snapshots','frames'];
const metrics=x=>({markedEquityKrw:x.markedEquityKrw,maxDrawdownPct:x.maxDrawdownPct,costKrw:x.costKrw,
  fills:x.fills,paused:Boolean(x.paused)});
async function validateDay(value,plan,day,root){
  const authorized=value?.source==='authorized-local-capture';
  const keys=['version','kind','day','source','recordedAt','replay',...(authorized?['entryProofs']:[])];
  if(!exact(value,keys)||value.version!==1||
    value.kind!=='krx-paper-week-day'||value.day!==day||
    !['synthetic','authorized-local-capture'].includes(value.source)||!stamp(value.recordedAt)||
    Date.parse(value.recordedAt)<close(plan,day)||Date.parse(value.recordedAt)>=plan.expires||
    !exact(value.replay,replayKeys))throw Error('invalid-evidence');
  const {snapshots,frames}=value.replay;
  const tradeDay=plan.calendar[day],end=close(plan,day),start=Date.parse(day+'T'+tradeDay.open+':00+09:00');
  if(!Array.isArray(snapshots)||!snapshots.length||snapshots.length>48||!Array.isArray(frames)||!frames.length||frames.length>48||
    frames.some((f,i)=>!f||time(f.at)!==(i?time(frames[i-1]?.closeAt):start)||
      time(f.closeAt)>end||time(f.closeAt)-time(f.at)!==1800000)||
    time(frames.at(-1)?.closeAt)!==end||snapshots.some(s=>!s||!(time(s.observedAt)>=start&&time(s.observedAt)<end))||
    !snapshots.some(s=>Array.isArray(s.holdings)&&s.holdings.length))throw Error('incomplete-session');
  if(authorized){
    if(!Array.isArray(value.entryProofs)||value.entryProofs.length!==snapshots.length)throw Error('missing-entry-proof');
    for(let i=0;i<snapshots.length;i++){
      const proof=await readKrxPaperWeekEntryProof(root,{day,snapshot:snapshots[i],proof:value.entryProofs[i],
        notAfter:new Date(value.recordedAt)});
      if(proof?.kind!=='krx-paper-week-entry-check'||proof.scope!=='scanner-paper-basket-only')
        throw Error('unverified-entry-proof');
    }
  }
  const input={...value.replay,source:value.source,calendar:{[day]:tradeDay}};
  if(authorized) {
    validateKrxPaperReplayInput(input);
    const symbols=[...new Set(snapshots.flatMap(s=>s.holdings.map(h=>h.symbol)))];
    if(!symbols.length||frames.some(frame=>symbols.some(symbol=>
      !Number.isSafeInteger(frame.quotes?.[symbol]?.close)||frame.quotes[symbol].close<=0)))throw Error('incomplete-marks');
    // Local archives can prove a consistent roster and complete marks, not exact
    // execution-time supply, independently verified actions or real fill quantity.
    return {coverageOnly:true};
  }
  const result=replayKrxBasket(input);
  if(result.latestAligned?.at!==iso(end)||result.alignedRisk.coverage!=='complete-input'||
      !result.strategy.reconciled||!result.baseline.reconciled||result.strategy.paused||
      result.baseline.paused)throw Error('unverified-session');
  return {input,source:value.source};
}
const settings=x=>json([x.source,x.initialKrw,x.feeBps,x.slippageBps,x.participationBps]);
function combined(days,plan){
  const first=days[0], taxes={};
  for(const input of days)for(const [s,tax] of Object.entries(input.sellTaxBps)){
    if(Object.hasOwn(taxes,s)&&taxes[s]!==tax)throw Error('mixed-costs');
    taxes[s]=tax;
  }
  return replayKrxBasket({...first,sellTaxBps:taxes,calendar:plan.calendar,
    snapshots:days.flatMap(x=>x.snapshots),frames:days.flatMap(x=>x.frames)});
}
export function krxPaperWeekPlanDigest(plan){
  return createHash('sha256').update(json([plan.weekId,plan.calendar,plan.expiresAt,plan.evidenceDirectory])).digest('hex');
}
export async function runKrxPaperWeek(root,raw,{now=new Date(),read=readKrxPaperWeekFile}={}){
  const plan=validateKrxPaperWeekPlan(raw),digest=krxPaperWeekPlanDigest(plan);
  const runDir=join(root,'paper-weeks',plan.weekId), frozen=join(runDir,'final.json');
  await mkdir(runDir,{recursive:true,mode:0o700});
  const registered=join(runDir,'plan-digest.json');
  const temporary=registered+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temporary,json({digest}),{mode:0o600,flag:'wx',flush:true});
    try {await link(temporary,registered);}catch(e){if(e.code!=='EEXIST')throw e;}
  }finally {await rm(temporary,{force:true});}
  if((await readKrxPaperWeekFile(registered,1024)).digest!==digest)throw Error('plan-changed');
  if(!Number.isFinite(+now))throw Error('invalid-clock');
  const lastPath=join(runDir,'last-status.json');
  let finished=null;
  try {finished=await readKrxPaperWeekFile(frozen,16384);}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const publish=async status=>{await writeAtomic(join(root,'paper-week-status.json'),status);return status;};
  const acceptable=status=>exact(status,['version','kind','mode','state','weekId','generatedAt','expectedDays',
    'days','verifiedDays','noLiveOrders'])&&status.version===1&&status.kind==='krx-paper-week'&&status.mode==='paper-only'&&
    status.weekId===plan.weekId&&status.noLiveOrders===true&&stamp(status.generatedAt)&&Date.parse(status.generatedAt)<=+now&&
    json(status.expectedDays)===json(plan.days)&&Array.isArray(status.days)&&status.days.length===5&&
    status.days.every((row,i)=>exact(row,['day','state'])&&row.day===plan.days[i]&&['verified','coverage-only','waiting','missing','rejected'].includes(row.state))&&
    status.verifiedDays===status.days.filter(x=>x.state==='verified').length&&
    ['waiting','complete','expired'].includes(status.state)&&(status.state==='complete')===(status.verifiedDays===5);
  const build=(rows,state)=>({version:1,kind:'krx-paper-week',mode:'paper-only',state,weekId:plan.weekId,generatedAt:now.toISOString(),
    expectedDays:plan.days,days:rows,verifiedDays:rows.filter(x=>x.state==='verified').length,noLiveOrders:true});
  if(finished){
    if(finished.digest!==digest||!acceptable(finished.status)||!['complete','expired'].includes(finished.status.state))throw Error('invalid-final');
    return publish(finished.status);
  }
  if(+now>=plan.expires){
    // A later file drop cannot turn an expired run into a successful one.
    let last=null;
    try{last=await readKrxPaperWeekFile(lastPath,16384);}catch(e){if(e.code!=='ENOENT')throw e;}
    if(last&&(!acceptable(last)||last.state!=='waiting'||Date.parse(last.generatedAt)>=plan.expires))throw Error('invalid-progress');
    const rows=plan.days.map((day,i)=>({day,state:['verified','coverage-only','rejected'].includes(last?.days[i]?.state)?last.days[i].state:'missing'}));
    const status=build(rows,'expired');
    await writeAtomic(frozen,{digest,status});
    return publish(status);
  }
  const verified=[], rows=[];
  for(const day of plan.days){
    if(+now<close(plan,day)){rows.push({day,state:'waiting'});continue;}
    let value;
    try{value=await read(join(root,plan.evidenceDirectory,day+'.json'));}
    catch(e){rows.push({day,state:e.code==='ENOENT'?'missing':'rejected'});continue;}
    try {
      if(Date.parse(value.recordedAt)>+now)throw Error('future-capture');
      const {input,coverageOnly}=await validateDay(value,plan,day,root);
      if(coverageOnly){rows.push({day,state:'coverage-only'});continue;}
      if(verified.length&&settings(verified[0])!==settings(input))throw Error('mixed-source-or-config');
      for(const old of verified)for(const [s,tax] of Object.entries(input.sellTaxBps))
        if(Object.hasOwn(old.sellTaxBps,s)&&tax!==old.sellTaxBps[s])throw Error('mixed-costs');
      verified.push(input);rows.push({day,state:'verified'});
    }catch{rows.push({day,state:'rejected'});}
  }
  let outcome=null;
  if(verified.length===5) {
    try{
      const r=combined(verified,plan);
      if(r.latestAligned?.at!==iso(close(plan,plan.days[4]))||r.alignedRisk.coverage!=='complete-input'||
        !r.strategy.reconciled||!r.baseline.reconciled||r.strategy.paused||r.baseline.paused)throw Error('incomplete-comparison');
      outcome={version:1,kind:'krx-paper-week-metrics',mode:'paper-only',weekId:plan.weekId,
        sample:verified[0].source,latestAligned:r.latestAligned,strategy:metrics(r.strategy),baseline:metrics(r.baseline),noLiveOrders:true};
    }catch{rows.at(-1).state='rejected';}
  }
  const state=outcome?'complete':'waiting',status=build(rows,state);
  if(state==='complete') {
    await writeAtomic(join(runDir,'paper-week-metrics.json'),outcome);
    await writeAtomic(frozen,{digest,status});
  }else await writeAtomic(lastPath,status);
  return publish(status);
}
