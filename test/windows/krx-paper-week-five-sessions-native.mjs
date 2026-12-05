import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {krxPaperWeekPlanDigest,validateKrxPaperWeekPlan} from '../../lib/krx-paper-week.js';
import {readCommittedKrxPaperMetrics} from '../../lib/krx-paper-metrics-commit.js';
import {checkKrxWindowsPaperLocalRoot} from '../../lib/krx-paper-windows-preflight.js';

const dayMs=24*60*60000,offsetKst=9*60*60000;
const closeAt=day=>Date.parse(day+'T15:30:00+09:00');
const iso=at=>new Date(at).toISOString();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

// Fixture calendar only. A weekday here is not evidence that KRX was open.
function syntheticCompletedWeekdays(now){
  const localDate=iso(now+offsetKst).slice(0,10);
  const midnight=Date.parse(localDate+'T00:00:00Z');
  const days=[];
  for(let i=0;i<12&&days.length<5;i++){
    const at=midnight-i*dayMs,day=iso(at).slice(0,10);
    if(![0,6].includes(new Date(at).getUTCDay())&&closeAt(day)<=now-60000)days.push(day);
  }
  return days.reverse();
}
function syntheticSession(day,i){
  const start=Date.parse(day+'T09:00:00+09:00');
  const bar=n=>iso(start+n*30*60000);
  const symbol='000001',price=10000+i*100;
  return {version:1,kind:'krx-paper-week-day',day,source:'synthetic',recordedAt:bar(13),
    replay:{initialKrw:1000000,feeBps:10,slippageBps:15,participationBps:100,sellTaxBps:{[symbol]:10},
      snapshots:[{observedAt:iso(start+60000),universeAsOf:bar(0),holdings:[{symbol,sector:'synthetic',paperBps:800}]}],
      frames:Array.from({length:13},(_,j)=>({at:bar(j),closeAt:bar(j+1),
        quotes:{[symbol]:{open:price,close:price,openVolume:1000,halted:false,corporateAction:false}}}))}};
}

test('relative fixture excludes KST weekends and the current weekday until after its synthetic close',()=>{
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2026-12-11T06:30:30Z')),
    ['2026-12-04','2026-12-07','2026-12-08','2026-12-09','2026-12-10']);
  const completed=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2026-12-11T06:31:00Z')),completed);
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2026-12-13T10:00:00Z')),completed);
});

test('hosted Windows CLI verifies five closed synthetic sessions and a committed synthetic-only artifact',{
  skip:process.platform!=='win32'||process.env.KRX_RUN_WINDOWS_FIVE_SYNTHETIC_FIXTURE!=='1',
  timeout:235000,
},async()=>{
  const tempRoot=await checkKrxWindowsPaperLocalRoot(process.env.RUNNER_TEMP);
  const temporary=await mkdtemp(join(tempRoot,'paper-five-hosted-'));
  try{
    const now=Date.now(),days=syntheticCompletedWeekdays(now);
    assert.equal(days.length,5);
    const dataDir=join(temporary,'synthetic data'),root=join(dataDir,'kr');
    const plan={version:1,kind:'krx-paper-week-plan',weekId:'hosted-five-synthetic',evidenceDirectory:'fixture-inputs',
      expiresAt:iso(now+60*60000),calendar:Object.fromEntries(days.map(day=>[day,{open:'09:00',close:'15:30'}]))};
    const normalized=validateKrxPaperWeekPlan(plan);
    const evidenceFolder=join(root,plan.evidenceDirectory);
    await mkdir(evidenceFolder,{recursive:true});
    for(const [i,day] of days.entries()){
      await writeFile(join(evidenceFolder,day+'.json'),JSON.stringify(syntheticSession(day,i)),{flag:'wx'});
    }
    const planFile=join(temporary,'five closed sessions plan.json');
    const original=Buffer.from(JSON.stringify(plan)+'\n','utf8'),originalSha=hash(original);
    await writeFile(planFile,original,{flag:'wx'});
    const entry=fileURLToPath(new URL('../../scripts/krx-paper-week.mjs',import.meta.url));
    const {SystemRoot,WINDIR,LOCALAPPDATA}=process.env;
    const executed=spawnSync(process.execPath,[entry,planFile,'--manifest-sha256='+originalSha],{
      env:{SystemRoot,WINDIR:WINDIR||SystemRoot,LOCALAPPDATA,MARKET_DESK_DIR:dataDir},
      encoding:'utf8',timeout:210000,windowsHide:true});
    // The fixture is synthetic, and error output is limited to the executable's
    // own redacted status. Never print the environment or local paths.
    assert.equal(executed.status,0,executed.signal?'Synthetic evaluator timed out or was interrupted.':executed.stderr.trim());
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
  }finally{await rm(temporary,{recursive:true,force:true});}
});
