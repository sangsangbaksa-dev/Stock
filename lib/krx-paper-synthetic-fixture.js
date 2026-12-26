import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {krxPaperWeekPlanDigest,validateKrxPaperWeekPlan} from './krx-paper-week.js';
import {readCommittedKrxPaperMetrics} from './krx-paper-metrics-commit.js';
import {isKrxSession,krxOpenAt} from '../public/krx-sessions.js';
import {checkKrxWindowsPaperLocalRoot} from './krx-paper-windows-preflight.js';

const dayMs=24*60*60000,offsetKst=9*60*60000;
const closeAt=day=>Date.parse(day+'T15:30:00+09:00');
const iso=at=>new Date(at).toISOString();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

// Synthetic prices only, but fixture sessions must respect known exchange closures and delayed opens.
export function syntheticCompletedWeekdays(now){
  const localDate=iso(now+offsetKst).slice(0,10);
  const midnight=Date.parse(localDate+'T00:00:00Z');
  const days=[];
  for(let i=0;i<30&&days.length<5;i++){
    const at=midnight-i*dayMs,day=iso(at).slice(0,10);
    if(isKrxSession(day)&&closeAt(day)<=now-60000)days.push(day);
  }
  return days.reverse();
}
function syntheticSession(day,i){
  const start=Date.parse(day+'T'+krxOpenAt(day)+':00+09:00'),bars=(closeAt(day)-start)/(30*60000);
  const bar=n=>iso(start+n*30*60000);
  const symbol='000001',price=10000+i*100;
  return {version:1,kind:'krx-paper-week-day',day,source:'synthetic',recordedAt:bar(bars),
    replay:{initialKrw:1000000,feeBps:10,slippageBps:15,participationBps:100,sellTaxBps:{[symbol]:10},
      snapshots:[{observedAt:iso(start+60000),universeAsOf:bar(0),holdings:[{symbol,sector:'synthetic',paperBps:800}]}],
      frames:Array.from({length:bars},(_,j)=>({at:bar(j),closeAt:bar(j+1),
        quotes:{[symbol]:{open:price,close:price,openVolume:1000,halted:false,corporateAction:false}}}))}};
}

// Internal fixture: accepts no paths, calendar, account or provider input.
export async function runKrxPaperSyntheticFixture(){
  const temp=tmpdir();
  if(!isAbsolute(temp))throw Error('non-local-path');
  const windows=process.platform==='win32';
  const tempRoot=windows?await checkKrxWindowsPaperLocalRoot(temp):temp;
  const temporary=await mkdtemp(join(tempRoot,'krx-paper-self-check-'));
  try{
    const now=Date.now(),days=syntheticCompletedWeekdays(now);
    assert.equal(days.length,5);
    const dataDir=join(temporary,'synthetic data'),root=join(dataDir,'kr');
    const plan={version:1,kind:'krx-paper-week-plan',weekId:'self-check-synthetic',evidenceDirectory:'fixture-inputs',
      expiresAt:iso(now+60*60000),calendar:Object.fromEntries(days.map(day=>[day,{open:krxOpenAt(day),close:'15:30'}]))};
    const normalized=validateKrxPaperWeekPlan(plan);
    const evidenceFolder=join(root,plan.evidenceDirectory);
    await mkdir(evidenceFolder,{recursive:true});
    for(const [i,day] of days.entries()){
      await writeFile(join(evidenceFolder,day+'.json'),JSON.stringify(syntheticSession(day,i)),{flag:'wx'});
    }
    const planFile=join(temporary,'five closed sessions plan.json');
    const original=Buffer.from(JSON.stringify(plan)+'\n','utf8'),originalSha=hash(original);
    await writeFile(planFile,original,{flag:'wx'});
    const entry=fileURLToPath(new URL('../scripts/krx-paper-week.mjs',import.meta.url));
    const {SystemRoot,WINDIR,LOCALAPPDATA}=process.env;
    const executed=spawnSync(process.execPath,[entry,planFile,'--manifest-sha256='+originalSha],{
      cwd:fileURLToPath(new URL('..',import.meta.url)),
      env:{...(windows?{SystemRoot,WINDIR:WINDIR||SystemRoot,LOCALAPPDATA}:{}),MARKET_DESK_DIR:dataDir},
      encoding:'utf8',timeout:210000,windowsHide:true});
    if(executed.error?.code==='ETIMEDOUT')throw Error('fixture-timeout');
    if(executed.status!==0)throw Error('fixture-evaluator-failed');
    const summary=JSON.parse(executed.stdout);
    assert.equal(summary.kind,'krx-paper-week');
    assert.equal(summary.mode,'paper-only');
    assert.equal(summary.noLiveOrders,true);
    assert.equal(summary.state,'complete');
    assert.equal(summary.verifiedDays,5);
    assert.equal(summary.comparisonState,'complete');
    assert.deepEqual(summary.expectedDays,days);
    assert(summary.days.every(row=>row.state==='verified'&&row.reasonCode===null));
    assert.equal(hash(await readFile(planFile))===originalSha,true,'The original plan bytes changed.');
    assert.deepEqual(JSON.parse(await readFile(join(root,'paper-week-status.json'),'utf8')),summary);
    const metrics=await readCommittedKrxPaperMetrics(root,{plan:normalized,digest:krxPaperWeekPlanDigest(normalized)});
    assert.equal(metrics.kind,'krx-paper-week-metrics');
    assert.equal(metrics.sample,'synthetic');
    assert.equal(metrics.mode,'paper-only');
    assert.equal(metrics.noLiveOrders,true);
    assert.equal(metrics.latestAligned.at,iso(closeAt(days.at(-1))));
    return summary.verifiedDays;
  }finally{
    try{await rm(temporary,{recursive:true,force:true,maxRetries:2,retryDelay:100});}
    catch{throw Error('fixture-cleanup-failed');}
  }
}
