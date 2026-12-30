import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readKrxAutomaticCompletionMarker,readKrxBudgetStatus} from '../lib/krx-budget-store.js';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {krxReviewPolicy} from '../public/trade-case.js';
import {seoulDay} from '../lib/krx-universe.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxPortfolioBaseline} from '../public/krx-sweep.js';

const now=new Date('2026-12-04T01:02:00Z'),day='2026-12-04';
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'krx-completion-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const claims=join(root,day,'claims');
  return {root,claims,marker:join(claims,'.automatic-follow-through')};
}
test('read-only marker snapshot separates absent, unverified, and unreadable without writing or exposing private data',async t=>{
  const {root,claims,marker}=await fixture(t), check=()=>readKrxAutomaticCompletionMarker(root,now);
  assert.equal(await check(),'absent');
  assert.deepEqual(await readdir(root),[]);
  await mkdir(claims,{recursive:true});
  await writeFile(marker,'private fixture');
  assert.equal(await check(),'unreadable');
  assert.equal(await readFile(marker,'utf8'),'private fixture');
  await rm(marker);await mkdir(marker);
  await writeFile(join(marker,'private-note'),'do not read');
  assert.equal(await check(),'completion-unverified');
  assert.equal(await readKrxAutomaticCompletionMarker(root,new Date('2026-12-04T15:00:00Z')),'absent');
  assert.equal(await check(),'completion-unverified');
  assert.deepEqual(await readdir(marker),['private-note']);
});
test('after an interrupted tracked claim, a later fresh slot records rules without another call, claim, or refund',async t=>{
  const {root,claims,marker}=await fixture(t);
  const symbol='100001',weights={[symbol]:500},save=(path,value)=>writeFile(path,JSON.stringify(value));
  const packet=(checkedAt,quoteAt)=>({mode:'full',budgetPolicy:krxBudgetId,reviewPolicy:krxReviewPolicy,
    portfolioBaseline:krxPortfolioBaseline(weights,null),review:[symbol],facts:[{symbol,fresh:true,move:.02}],
    eventKeys:[symbol+':price:'+quoteAt],daily:[{symbol,sessions:22}],roundTripCostBps:{[symbol]:25},
    draft:{market:'KRX',version:1,state:'complete',reviewPolicy:krxReviewPolicy,checkedAt,
      rows:[{symbol,currentBps:500,route:'urgent',trigger:'price',quoteAt}]}});
  const usage=at=>save(join(root,day+'-usage.json'),{checkedAt:at,sessionPct:1,weeklyPct:20,fableWeeklyPct:1,observedBps:0});
  const earlier=day+'T00:31:00Z',first=join(root,'first.json');
  await save(join(root,'positions.json'),weights);await usage(earlier);
  await save(first,packet(earlier,day+'T00:30:00Z'));
  // The previous process exits after a successful claim; there is no model or network client.
  const source=`import {claimKrxBudget} from './lib/krx-budget-store.js';
    import {readFile} from 'node:fs/promises';
    const [root,file,at]=process.argv.slice(1);
    const result=await claimKrxBudget(root,await readFile(file,'utf8'),'urgent',new Date(at),{automatic:true,trackExecution:true});
    if(result.mode!=='claimed')throw new Error('fixture failed before reserving');
    process.exit(73);`;
  await assert.rejects(promisify(execFile)(process.execPath,['--input-type=module','-e',source,root,first,earlier],
    {cwd:fileURLToPath(new URL('..',import.meta.url))}),e=>e.code===73);
  const before=await readKrxBudgetStatus(root,now);
  assert.equal(before.automaticCompletionMarker,'completion-unverified');
  assert.equal(before.automaticClaims.urgent,1);assert.ok(before.reservedBps>0);
  const entries=await readdir(claims);
  const later=join(root,day,'0100Z.json');
  await usage(day+'T01:01:00Z');await save(later,packet(day+'T01:01:00Z',day+'T01:00:00Z'));
  let clients=0;
  const run=await runKrxAutoCycle({now:()=>now,checkMarket:()=>({file:later}),
    runClaude:file=>runKrxAutomatic(root,file,{now,readSharedInstruction:null,clientFactory:()=>{
      clients++;throw Error('unexpected client');
    }}),rulesOnly:(file,options)=>saveRuleObservation(file,{...options,now})});
  assert.equal(clients,0);assert.equal(run.failed,false);assert.equal(run.health.state,'rules');
  assert.match(run.result.reason,/실행 중인지 종료됐는지 확인할 수 없어/);
  assert.equal(JSON.parse(await readFile(later.replace('.json','.rules.json'),'utf8')).rows[0].symbol,symbol);
  assert.deepEqual(await readdir(claims),entries);
  const after=await readKrxBudgetStatus(root,now);
  assert.equal(after.automaticCompletionMarker,'completion-unverified');
  assert.equal(after.reservedBps,before.reservedBps);assert.deepEqual(after.automaticClaims,before.automaticClaims);
  assert.deepEqual(await readdir(marker),[]);
});

const supportedDoctorRuntime=process.versions.node.split('.')[0]==='24';
test(supportedDoctorRuntime?
  'native Windows doctor shows unverified completion without querying a real task or exposing the data root':
  'native Windows doctor rejects an unsupported Node version before reporting private status',
  {skip:process.platform!=='win32'},async t=>{
    const {root}=await fixture(t),kr=join(root,'kr'),at=new Date();
    // Include either side of KST midnight so a slow CI launch cannot change the fixture.
    for(const day of new Set([seoulDay(at),seoulDay(new Date(+at+60000))])){
      await mkdir(join(kr,day,'claims','.automatic-follow-through'),{recursive:true});
    }
    const frame='KRX1:'+Buffer.from(JSON.stringify({state:'missing'})).toString('base64');
    const env={SystemRoot:process.env.SystemRoot,MARKET_DESK_DIR:root};
    const proc=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/krx-windows-doctor.mjs',import.meta.url)),'S-1-5-21-111-222-333-1001'],
      {input:frame,encoding:'utf8',windowsHide:true,env,timeout:15000});
    if(!supportedDoctorRuntime){
      assert.equal(proc.status,1);
      assert.equal(proc.stdout,'');
      assert.equal(proc.stderr.trim(),'Market Desk Windows preflight failed: runtime.');
      return;
    }
    assert.equal(proc.status,0,proc.stderr);
    const info=JSON.parse(proc.stdout);
    assert.equal(info.task.state,'missing');
    assert.equal(info.local.automaticCompletionMarker,'completion-unverified');
    assert.equal(proc.stdout.includes('krx-completion-'),false);
  });
