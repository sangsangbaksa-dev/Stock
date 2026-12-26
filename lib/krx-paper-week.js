import {createHash,randomUUID} from 'node:crypto';
import {link,lstat,mkdir,open,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {krxPaperJsonBytes as paperBytes,makeKrxPaperMetricsCommit,readCommittedKrxPaperMetrics,verifyKrxPaperMetricsCommit} from './krx-paper-metrics-commit.js';
import {readKrxPaperWeekEntryBytes,readKrxPaperWeekEntryProof} from './krx-paper-week-entry-proof.js';
import {validateKrxCoverageDayReceipt} from './krx-paper-coverage-day.js';
import {replayKrxBasket,validateKrxPaperReplayInput} from './krx-paper-replay.js';
import {krxPaperTime as time,krxReplaySession,usableKrxOpen,assertKrxPaperCalendar} from '../public/krx-paper-execution.js';
const DAY=86400000;
const iso=n=>new Date(n).toISOString();
const json=x=>JSON.stringify(x);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
class PaperDayIssue extends Error {
  constructor(code){super('paper-day-validation');this.code=code;}
}
const issue=code=>new PaperDayIssue(code);
class PaperClockError extends Error {
  constructor(){super('invalid-clock');}
}
class PaperDeadline extends Error {
  constructor(at){super('paper-deadline-crossed');this.at=at;}
}
const isTimingError=e=>e instanceof PaperDeadline||e instanceof PaperClockError;
const knownReasons={
  waiting:['before-close'],
  missing:['file-absent-after-close','not-observed-before-deadline'],
  'coverage-only':['execution-evidence-unverified','observed-window-only'],
  rejected:['input-unreadable','input-shape-or-time-invalid','incomplete-session-evidence','entry-eligibility-unverified',
    'replay-basis-mismatch','replay-unverified','unknown-validation-failure'],
  verified:[null],
};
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
  // Exactly the same confirmed closure and delayed opening rules as replay.
  try{assertKrxPaperCalendar(calendar);}catch{throw Error('invalid-session');}
  const end=Date.parse(days[4]+'T'+calendar[days[4]].close+':00+09:00'),expires=Date.parse(raw.expiresAt);
  if(expires<=end||expires>end+7*DAY)throw Error('invalid-deadline');
  return {...raw,calendar,days,expires};
}
const close=(plan,day)=>Date.parse(day+'T'+plan.calendar[day].close+':00+09:00');
export async function readKrxPaperWeekFile(path,max=8*1024*1024,expectedSha=null,beforeRead=()=>{}) {
  const invalid=()=>Error('invalid-file');
  if(!Number.isSafeInteger(max)||max<1||max>8*1024*1024)throw invalid();
  beforeRead();
  const first=await lstat(path);
  if(!first.isFile()||first.nlink!==1||first.size<1||first.size>max)throw invalid();
  const same=stat=>stat.isFile()&&stat.nlink===1&&stat.dev===first.dev&&stat.ino===first.ino&&
    stat.size===first.size&&stat.mtimeMs===first.mtimeMs&&stat.ctimeMs===first.ctimeMs;
  beforeRead();
  const inFile=await open(path,'r');
  try{
    beforeRead();
    if(!same(await inFile.stat()))throw invalid();
    const buffer=Buffer.alloc(first.size+1);
    let used=0;
    while(used<buffer.length){
      beforeRead();
      const {bytesRead}=await inFile.read(buffer,used,buffer.length-used,used);
      if(!bytesRead)break;
      used+=bytesRead;
    }
    beforeRead();
    if(used!==first.size||!same(await inFile.stat()))throw invalid();
    beforeRead();
    if(!same(await lstat(path)))throw invalid();
    beforeRead();
    const raw=buffer.subarray(0,used);
    if(expectedSha!==null&&(!/^[a-f0-9]{64}$/.test(expectedSha)||
      createHash('sha256').update(raw).digest('hex')!==expectedSha))throw Error('manifest-mismatch');
    // Hash the original bytes first. TextDecoder accepts a single Windows
    // UTF-8 BOM but rejects malformed sequences rather than replacing them.
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}
    catch{throw invalid();}
  }finally{await inFile.close();}
}
async function writeAtomic(path,value,beforeRename=()=>{}){
  const tmp=path+'.'+randomUUID()+'.tmp';
  beforeRename();
  try {
    await writeFile(tmp,paperBytes(value),{mode:0o600,flag:'wx',flush:true});
    beforeRename();
    await rename(tmp,path);
  }
  finally {await rm(tmp,{force:true});}
}
const replayKeys=['initialKrw','feeBps','slippageBps','sellTaxBps','participationBps','snapshots','frames'];
const metrics=x=>({markedEquityKrw:x.markedEquityKrw,maxDrawdownPct:x.maxDrawdownPct,costKrw:x.costKrw,
  fills:x.fills,paused:Boolean(x.paused)});
const packetCap=8*1024*1024;
const dayPacketCap=64*1024*1024;
const coverageKeyErrors=new Set(['invalid-coverage-scan-slot','invalid-coverage-packet','unverified-coverage-basket',
  'invalid-entry-proof','invalid-entry-packet-bytes','entry-packet-digest-mismatch','unverified-entry-packet',
  'entry-snapshot-mismatch','entry-snapshot-time','invalid-entry-basket','unverified-explicit-cash','unverified-direct-equity-entry']);
async function validateCoverageDay(value,plan,day,root,now,beforeRead){
  const keys=['version','kind','day','recordedAt','snapshots','entryProofs','frames'];
  if(value&&Object.hasOwn(value,'window'))keys.push('window');
  if(!exact(value,keys)||
    value.version!==1||value.day!==day||!stamp(value.recordedAt)||
    Date.parse(value.recordedAt)<close(plan,day)||Date.parse(value.recordedAt)>=plan.expires||
    Date.parse(value.recordedAt)>+now||!Array.isArray(value.snapshots)||value.snapshots.length<1||
    value.snapshots.length>48||!Array.isArray(value.entryProofs)||value.entryProofs.length!==value.snapshots.length)
    throw issue('input-shape-or-time-invalid');
  const entryPacketBytes=[];
  let remaining=dayPacketCap;
  for(const proof of value.entryProofs){
    try{
      const packet=await readKrxPaperWeekEntryBytes(root,{day,proof,maxBytes:Math.min(packetCap,remaining),beforeRead});
      remaining-=packet.byteLength;
      entryPacketBytes.push(packet);
    }catch(e){if(isTimingError(e))throw e;beforeRead();throw issue('entry-eligibility-unverified');}
  }
  try {
    return validateKrxCoverageDayReceipt(value,{day,session:plan.calendar[day],deadline:plan.expiresAt,asOf:now,entryPacketBytes});
  }catch(e){
    if(/^invalid-coverage-(?:context|envelope|observation-time)$/.test(e.message))throw issue('input-shape-or-time-invalid');
    if(coverageKeyErrors.has(e.message))
      throw issue('entry-eligibility-unverified');
    throw issue('incomplete-session-evidence');
  }
}
// A cash ledger can be fully marked even when a later target had no opening
// evidence at all. In zero-fill synthetic diagnostics, keep the day unverified
// if a still-pending nonzero target could have traded in an unknown opening.
function unknownZeroFillOpening(input,result){
  if(result.strategy.fills!==0||result.strategy.waitRounds===0)return false;
  let cursor=0,holdings=[];
  for(const frame of input.frames){
    const start=time(frame.at);
    while(cursor<input.snapshots.length&&time(input.snapshots[cursor].observedAt)<start)
      holdings=input.snapshots[cursor++].holdings;
    if(!holdings.length)continue;
    const opens=holdings.map(h=>frame.quotes[h.symbol]);
    // One expressly unavailable constituent prevents a common opening. An
    // absent value or an indicative price with no size is not such evidence.
    if(opens.some(q=>q?.halted===true||q?.open===null&&q.openVolume===0))continue;
    if(!opens.every(usableKrxOpen))return true;
    // Nothing to trade at an evidenced opening, not an unknown no-fill. A
    // zero-fill replay never held shares, so its equity is the original cash.
    if(holdings.every((h,i)=>Math.floor(input.initialKrw*h.paperBps/10000/opens[i].open)===0))
      holdings=[];
  }
  return false;
}

async function validateDay(value,plan,day,root,beforeRead){
  const authorized=value?.source==='authorized-local-capture';
  const keys=['version','kind','day','source','recordedAt','replay',...(authorized?['entryProofs']:[])];
  if(!exact(value,keys)||value.version!==1||
    value.kind!=='krx-paper-week-day'||value.day!==day||
    !['synthetic','authorized-local-capture'].includes(value.source)||!stamp(value.recordedAt)||
    Date.parse(value.recordedAt)<close(plan,day)||Date.parse(value.recordedAt)>=plan.expires||
    !exact(value.replay,replayKeys))throw issue('input-shape-or-time-invalid');
  const {snapshots,frames}=value.replay;
  const tradeDay=plan.calendar[day],end=close(plan,day),start=Date.parse(day+'T'+tradeDay.open+':00+09:00');
  if(!Array.isArray(snapshots)||!snapshots.length||snapshots.length>48||!Array.isArray(frames)||!frames.length||frames.length>48||
    frames.some((f,i)=>!f||time(f.at)!==(i?time(frames[i-1]?.closeAt):start)||
      time(f.closeAt)>end||time(f.closeAt)-time(f.at)!==1800000)||
    time(frames.at(-1)?.closeAt)!==end||snapshots.some(s=>!s||!(time(s.observedAt)>=start&&time(s.observedAt)<end))||
    !snapshots.some(s=>Array.isArray(s.holdings)&&s.holdings.length))throw issue('incomplete-session-evidence');
  if(authorized){
    if(!Array.isArray(value.entryProofs)||value.entryProofs.length!==snapshots.length)throw issue('entry-eligibility-unverified');
    for(let i=0;i<snapshots.length;i++){
      try{
        const proof=await readKrxPaperWeekEntryProof(root,{day,snapshot:snapshots[i],proof:value.entryProofs[i],
          notAfter:new Date(value.recordedAt),beforeRead});
        if(proof?.kind!=='krx-paper-week-entry-check'||proof.scope!=='scanner-paper-basket-only')throw Error('proof');
      }catch(e){if(isTimingError(e))throw e;beforeRead();throw issue('entry-eligibility-unverified');}
    }
  }
  const input={...value.replay,source:value.source,calendar:{[day]:tradeDay}};
  if(authorized) {
    try {validateKrxPaperReplayInput(input);}catch{throw issue('input-shape-or-time-invalid');}
    const symbols=[...new Set(snapshots.flatMap(s=>s.holdings.map(h=>h.symbol)))];
    if(!symbols.length||frames.some(frame=>symbols.some(symbol=>
      !Number.isSafeInteger(frame.quotes?.[symbol]?.close)||frame.quotes[symbol].close<=0)))throw issue('incomplete-session-evidence');
    // Local archives can prove a consistent roster and complete marks, not exact
    // execution-time supply, independently verified actions or real fill quantity.
    return {coverageOnly:true};
  }
  let result;
  try {result=replayKrxBasket(input);}catch{throw issue('replay-unverified');}
  if(result.latestAligned?.at!==iso(end)||result.alignedRisk.coverage!=='complete-input'||
      !result.strategy.reconciled||!result.baseline.reconciled||result.strategy.paused||
      result.baseline.paused||result.strategy.blockedActionRounds>0||unknownZeroFillOpening(input,result))throw issue('replay-unverified');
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
export async function runKrxPaperWeek(root,raw,options={}){
  // Use a stable snapshot for calendar and evidence lineage, but use live
  // time at I/O and commit boundaries. An explicit test time is fixed unless
  // the caller also supplies a clock.
  const fixed=options.now===undefined?undefined:+options.now;
  const clockNow=options.clock??(fixed===undefined?Date.now:()=>fixed);
  const now=new Date(+(fixed??clockNow())),read=options.read??readKrxPaperWeekFile;
  if(!Number.isFinite(+now))throw new PaperClockError();
  const plan=validateKrxPaperWeekPlan(raw),digest=krxPaperWeekPlanDigest(plan);
  let lastClock=+now;
  const beforeDeadline=()=>{
    const at=+clockNow();
    if(!Number.isFinite(at)||at<lastClock)throw new PaperClockError();
    lastClock=at;
    if(at>=plan.expires)throw new PaperDeadline(at);
  };
  const runDir=join(root,'paper-weeks',plan.weekId), frozen=join(runDir,'final.json');
  const registered=join(runDir,'plan-digest.json'),lastPath=join(runDir,'last-status.json');
  const confirmPlan=async()=>{
    if((await readKrxPaperWeekFile(registered,1024)).digest!==digest)throw Error('plan-changed');
  };
  try{await confirmPlan();}catch(e){
    if(e.code!=='ENOENT')throw e;
    // Missing pins cannot retroactively authenticate a surviving checkpoint.
    // An ordinary restart with a bound plan takes the read-only path above.
    for(const path of [lastPath,frozen]){
      try{await lstat(path);}catch(err){if(err.code==='ENOENT')continue;throw err;}
      throw Error('unbound-progress');
    }
    await mkdir(runDir,{recursive:true,mode:0o700});
    const temporary=registered+'.'+randomUUID()+'.tmp';
    try {
      await writeFile(temporary,json({digest}),{mode:0o600,flag:'wx',flush:true});
      try {await link(temporary,registered);}catch(err){if(err.code!=='EEXIST')throw err;}
    }finally {await rm(temporary,{force:true});}
    await confirmPlan();
  }
  let finished=null;
  try {finished=await readKrxPaperWeekFile(frozen,16384);}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const publish=async(status,beforeRename)=>{await writeAtomic(join(root,'paper-week-status.json'),status,beforeRename);return status;};
  const rootFields=['version','kind','mode','state','weekId','generatedAt','expectedDays','days','verifiedDays','noLiveOrders'];
  const statusStates=['waiting','complete','expired'];
  const acceptable=(status,asOf=now)=>{
    const v2=status?.version===2;
    if(!exact(status,v2?[...rootFields,'comparisonState']:rootFields)||![1,2].includes(status.version)||status.kind!=='krx-paper-week'||
      status.mode!=='paper-only'||status.weekId!==plan.weekId||status.noLiveOrders!==true||!stamp(status.generatedAt)||
      Date.parse(status.generatedAt)>+asOf||json(status.expectedDays)!==json(plan.days)||!Array.isArray(status.days)||
      status.days.length!==5||!statusStates.includes(status.state))return false;
    if(!status.days.every((row,i)=>exact(row,v2?['day','state','reasonCode']:['day','state'])&&row.day===plan.days[i]&&
      Object.hasOwn(knownReasons,row.state)&&(!v2||knownReasons[row.state].includes(row.reasonCode))))return false;
    const count=status.days.filter(x=>x.state==='verified').length;
    if(status.verifiedDays!==count)return false;
    if(!v2)return (status.state==='complete')===(count===5);
    const generated=Date.parse(status.generatedAt);
    if((status.state==='expired')!==(generated>=plan.expires)||
      status.days.some(row=>(row.state==='waiting')!==(generated<close(plan,row.day))))return false;
    return count<5?status.comparisonState==='pending'&&status.state!=='complete':
      status.state==='complete'?status.comparisonState==='complete':status.comparisonState==='unverified';
  };
  const build=(rows,state,comparisonState,asOf=now)=>({version:2,kind:'krx-paper-week',mode:'paper-only',state,weekId:plan.weekId,generatedAt:asOf.toISOString(),
    expectedDays:plan.days,days:rows,verifiedDays:rows.filter(x=>x.state==='verified').length,noLiveOrders:true,comparisonState});
  if(finished){
    if(finished.digest!==digest||!acceptable(finished.status)||!['complete','expired'].includes(finished.status.state))throw Error('invalid-final');
    // A preserved status only describes its historical run. Do not publish it
    // again after losing the evidence that sealed the synthetic comparison.
    if(finished.status.version===2&&finished.status.state==='complete'){
      try{await readCommittedKrxPaperMetrics(root,{plan,digest,now});}
      catch{throw Error('paper-metrics-unavailable');}
    }
    return publish(finished.status);
  }
  // The scheduler serializes this plan-wide read, evaluation and publication.
  // Only its own pinned, structurally valid progress establishes a clock floor;
  // the shared display may describe a different week.
  const readProgress=async asOf=>{
    let last;
    try{last=await readKrxPaperWeekFile(lastPath,16384);}catch(e){if(e.code==='ENOENT')return null;throw e;}
    if(!acceptable(last,Infinity)||last.state!=='waiting'||Date.parse(last.generatedAt)>=plan.expires)throw Error('invalid-progress');
    if(Date.parse(last.generatedAt)>+asOf)throw new PaperClockError();
    return last;
  };
  const expire=async asOf=>{
    // A later file drop cannot turn an expired run into a successful one.
    const last=await readProgress(asOf);
    // Legacy receipts did not distinguish the evidence source. Preserve their
    // historical counts and format; never promote these to current proof.
    if(last?.version===1){
      const status={...last,state:'expired',generatedAt:asOf.toISOString(),
        days:last.days.map(row=>row.state==='waiting'?{...row,state:'missing'}:row)};
      await writeAtomic(frozen,{digest,status});
      return publish(status);
    }
    const rows=plan.days.map((day,i)=>{
      const old=last?.days[i],state=old?.state;
      if(state==='verified')return {day,state,reasonCode:null};
      if(state==='coverage-only')return {day,state,reasonCode:old.reasonCode};
      if(state==='rejected')return {day,state,reasonCode:old.reasonCode??'unknown-validation-failure'};
      return {day,state:'missing',reasonCode:old?.reasonCode==='file-absent-after-close'?
        'file-absent-after-close':'not-observed-before-deadline'};
    });
    const status=build(rows,'expired',rows.every(row=>row.state==='verified')?'unverified':'pending',asOf);
    await writeAtomic(frozen,{digest,status});
    return publish(status);
  };
  if(+now>=plan.expires)return expire(now);
  await readProgress(now);
  const evaluate=async()=>{
    const verified=[], rows=[];
    for(const day of plan.days){
      beforeDeadline();
      if(+now<close(plan,day)){rows.push({day,state:'waiting',reasonCode:'before-close'});continue;}
      let value;
      try{value=await read(join(root,plan.evidenceDirectory,day+'.json'),undefined,undefined,beforeDeadline);}
      catch(e){if(isTimingError(e))throw e;beforeDeadline();rows.push(e.code==='ENOENT'?{day,state:'missing',reasonCode:'file-absent-after-close'}:
        {day,state:'rejected',reasonCode:'input-unreadable'});continue;}
      beforeDeadline();
      try {
        if(Date.parse(value?.recordedAt)>+now)throw issue('input-shape-or-time-invalid');
        if(value?.kind==='krx-paper-coverage-day'){
          const verdict=await validateCoverageDay(value,plan,day,root,now,beforeDeadline);
          rows.push({day,state:'coverage-only',reasonCode:verdict.omittedOpeningFrames>0?
            'observed-window-only':'execution-evidence-unverified'});
          continue;
        }
        const {input,coverageOnly}=await validateDay(value,plan,day,root,beforeDeadline);
        if(coverageOnly){rows.push({day,state:'coverage-only',reasonCode:'execution-evidence-unverified'});continue;}
        if(verified.length&&settings(verified[0])!==settings(input))throw issue('replay-basis-mismatch');
        for(const old of verified)for(const [s,tax] of Object.entries(input.sellTaxBps))
          if(Object.hasOwn(old.sellTaxBps,s)&&tax!==old.sellTaxBps[s])throw issue('replay-basis-mismatch');
        verified.push(input);rows.push({day,state:'verified',reasonCode:null});
      }catch(e){if(isTimingError(e))throw e;beforeDeadline();rows.push({day,state:'rejected',reasonCode:e instanceof PaperDayIssue?
        e.code:'unknown-validation-failure'});}
    }
    beforeDeadline();
    let outcome=null,comparisonState='pending';
    if(verified.length===5) {
      try{
        const r=combined(verified,plan);
        if(r.latestAligned?.at!==iso(close(plan,plan.days[4]))||r.alignedRisk.coverage!=='complete-input'||
          !r.strategy.reconciled||!r.baseline.reconciled||r.strategy.paused||r.baseline.paused||r.strategy.blockedActionRounds>0)throw Error('incomplete-comparison');
        outcome={version:1,kind:'krx-paper-week-metrics',mode:'paper-only',weekId:plan.weekId,
          sample:verified[0].source,latestAligned:r.latestAligned,strategy:metrics(r.strategy),baseline:metrics(r.baseline),noLiveOrders:true};
      }catch{comparisonState='unverified';}
    }
    const state=outcome?'complete':'waiting',status=build(rows,state,outcome?'complete':comparisonState);
    if(state==='complete') {
      const final={digest,status};
      const finalBytes=paperBytes(final),metricsBytes=paperBytes(outcome);
      const commit=makeKrxPaperMetricsCommit({finalBytes,metricsBytes});
      verifyKrxPaperMetricsCommit({finalBytes,metricsBytes,commitBytes:paperBytes(commit),plan,digest,now});
      await writeAtomic(join(runDir,'paper-week-metrics.json'),outcome,beforeDeadline);
      await writeAtomic(join(runDir,'paper-week-metrics-commit.json'),commit,beforeDeadline);
      await writeAtomic(frozen,final,beforeDeadline);
      return publish(status);
    }
    await writeAtomic(lastPath,status,beforeDeadline);
    // Keep reconciliation inside the run's lock if the one-shot expiry wake
    // arrived while waiting progress was being published.
    await publish(status,beforeDeadline);
    beforeDeadline();
    return status;
  };
  try{return await evaluate();}
  catch(e){if(e instanceof PaperDeadline)return expire(new Date(e.at));throw e;}
}
