import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,readdirSync} from 'node:fs';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {runKrxPaperWeek,validateKrxPaperWeekPlan,readKrxPaperWeekFile,krxPaperWeekPlanDigest} from '../lib/krx-paper-week.js';
import {readCommittedKrxPaperMetrics} from '../lib/krx-paper-metrics-commit.js';
const days=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
const plan={version:1,kind:'krx-paper-week-plan',weekId:'week-a',calendar:Object.fromEntries(days.map(d=>[d,{open:'09:00',close:'15:30'}])),
  expiresAt:'2026-12-12T00:00:00.000Z',evidenceDirectory:'samples'};
const after=new Date('2026-12-11T07:00:00Z');
const fixture=(day,i=0)=>{
  const start=Date.parse(day+'T00:00:00Z'),at=n=>new Date(start+n*1800000).toISOString();
  const symbol='005930',price=10000+i*100;
  return {version:1,kind:'krx-paper-week-day',day,source:'synthetic',recordedAt:at(13),
    replay:{initialKrw:1000000,feeBps:10,slippageBps:15,sellTaxBps:{[symbol]:10},participationBps:100,
      snapshots:[{observedAt:new Date(start+60000).toISOString(),universeAsOf:at(0),holdings:[{symbol,sector:'fixture',paperBps:800}]}],
      frames:Array.from({length:13},(_,x)=>({at:at(x),closeAt:at(x+1),quotes:{[symbol]:{open:price,close:price,openVolume:1000,halted:false,corporateAction:false}}}))}};
};
async function temp(t){
  const root=await mkdtemp(join(tmpdir(),'paper-week-'));
  t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(join(root,'samples'));
  return root;
}
async function save(root,value){await writeFile(join(root,'samples',value.day+'.json'),JSON.stringify(value));}
test('weekly plan is exactly five dated sessions with bounded KST deadline and no order path',()=>{
  assert.deepEqual(validateKrxPaperWeekPlan(plan).days,days);
  for(const bad of [{...plan,account:'unsafe'},{...plan,evidenceDirectory:'../..'},{...plan,expiresAt:'2026-12-11T06:30:00.000Z'},
    {...plan,calendar:{...plan.calendar,'2026-12-12':{open:'09:00',close:'15:30'}}},
    {...plan,calendar:{...plan.calendar,[days[0]]:{open:'09:07',close:'15:30'}}}]) assert.throws(()=>validateKrxPaperWeekPlan(bad));
});
test('a frozen complete run uses five actual local input files and publishes only a sanitized status',async t=>{
  const root=await temp(t);for(const [i,day] of days.entries())await save(root,fixture(day,i));
  const result=await runKrxPaperWeek(root,plan,{now:after});
  assert.equal(result.state,'complete');assert.equal(result.verifiedDays,5);
  const raw=await readFile(join(root,'paper-week-status.json'),'utf8');
  assert.doesNotMatch(raw,/005930|balance|samples/);
  const metrics=JSON.parse(await readFile(join(root,'paper-weeks','week-a','paper-week-metrics.json'),'utf8'));
  assert.equal(metrics.sample,'synthetic');assert.equal(metrics.mode,'paper-only');assert.equal(metrics.noLiveOrders,true);
  assert.equal(metrics.latestAligned.at,'2026-12-11T06:30:00.000Z');
  const never=()=>assert.fail('closed runs must not load evidence again');
  assert.deepEqual(await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:never}),result);
  await assert.rejects(runKrxPaperWeek(root,{...plan,evidenceDirectory:'different'},{now:after}),/plan-changed/);
});
test('sessions with missing, incomplete, or future evidence do not count or revive after deadline',async t=>{
  const root=await temp(t);await save(root,fixture(days[0]));
  const gap=fixture(days[2]);gap.replay.frames.splice(5,1);await save(root,gap);
  const future=fixture(days[3]);future.recordedAt='2026-12-11T09:00:00.000Z';await save(root,future);
  const before=await runKrxPaperWeek(root,plan,{now:after});
  assert.deepEqual(before.days.map(r=>r.state),['verified','missing','rejected','rejected','missing']);
  for(const day of days)await save(root,fixture(day));
  const never=()=>assert.fail('expired runs must not read new submissions');
  const expired=await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:never});
  assert.equal(expired.state,'expired');assert.equal(expired.verifiedDays,1);
  await assert.rejects(readFile(join(root,'paper-weeks','week-a','paper-week-metrics.json')),{code:'ENOENT'});
});
test('a future trading day does not load evidence prematurely',async t=>{
  const root=await temp(t);
  const result=await runKrxPaperWeek(root,plan,{now:new Date('2026-12-06T23:55:00Z'),read:()=>assert.fail('too early')});
  assert.deepEqual(result.days.map(x=>x.state),Array(5).fill('waiting'));
});

test('the scheduler hash pins exact validated bytes and refuses a changed manifest',async t=>{
  const root=await temp(t), file=join(root,'plan.json'), bytes=JSON.stringify(plan);
  const sha=createHash('sha256').update(bytes).digest('hex');
  await writeFile(file,bytes);
  assert.deepEqual(await readKrxPaperWeekFile(file,16384,sha),plan);
  await writeFile(file,bytes+'\n');
  await assert.rejects(readKrxPaperWeekFile(file,16384,sha),/manifest-mismatch/);
  assert.deepEqual(await readKrxPaperWeekFile(file,16384),plan);
});
test('non-synthetic capture cannot bypass the same-day original direct-equity gate',async t=>{
  const root=await temp(t);
  const {makeKrxPaperWeekEntryProof}=await import('../lib/krx-paper-week-entry-proof.js');
  const {krxEntryPolicy}=await import('../lib/krx-universe.js');
  const {krxReviewPolicy}=await import('../public/trade-case.js');
  const day=days[0],record=fixture(day),symbol='005930',type='KOSPI';
  record.source='authorized-local-capture';
  const key=label=>day+'T'+label+':00.000Z';
  const snapshot={observedAt:key('00:33'),universeAsOf:key('00:32'),holdings:record.replay.snapshots[0].holdings};
  const packet={reviewPolicy:krxReviewPolicy,draft:{version:1,state:'complete',market:'KRX',checkedAt:key('00:32'),
    reviewPolicy:krxReviewPolicy,rows:[{symbol,sector:'fixture',listingMarket:type,quoteAt:key('00:30'),currentBps:0}]},
    issues:[],entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:type,group:'ST',day,block:null}},
    universe:{dates:Object.fromEntries(['KOSPI','KOSDAQ','KONEX'].map(board=>[board,day]))},
    paperBasket:{type:'equal-weight-paper-reference',targetHoldings:10,cashBps:9200,holdings:snapshot.holdings},
    paperReplaySnapshot:snapshot};
  record.replay.snapshots=[snapshot];
  const bytes=Buffer.from(JSON.stringify(packet)+'\n');
  await mkdir(join(root,day)); await writeFile(join(root,day,'0030Z.json'),bytes);
  await save(root,record);
  assert.equal((await runKrxPaperWeek(root,plan,{now:after})).days[0].state,'rejected');
  record.entryProofs=[makeKrxPaperWeekEntryProof({day,snapshot,packetBytes:bytes,notAfter:new Date(record.recordedAt)})];
  await save(root,record);
  const coverage=await runKrxPaperWeek(root,plan,{now:after});
  assert.equal(coverage.days[0].state,'coverage-only');assert.equal(coverage.verifiedDays,0);
  const thin=structuredClone(record);delete thin.replay.frames[0].quotes[symbol];
  await save(root,thin);
  assert.equal((await runKrxPaperWeek(root,plan,{now:after})).days[0].state,'rejected');
  packet.entryEligibility[symbol].group='EF';
  const derivative=JSON.stringify(packet)+'\n';
  record.entryProofs[0].packetSha256=createHash('sha256').update(derivative).digest('hex');
  await writeFile(join(root,day,'0030Z.json'),derivative);await save(root,record);
  assert.equal((await runKrxPaperWeek(root,plan,{now:after})).days[0].state,'rejected');
});
test('v2 preserves five valid daily replays when only the weekly comparison fails',async t=>{
  const root=await temp(t);
  for(const [i,day] of days.entries()){
    const value=fixture(day,i);
    if(i===4)value.replay.snapshots[0].holdings[0].sector='distinct-fixture';
    await save(root,value);
  }
  const status=await runKrxPaperWeek(root,plan,{now:after});
  assert.equal(status.version,2);assert.equal(status.state,'waiting');
  assert.equal(status.comparisonState,'unverified');assert.equal(status.verifiedDays,5);
  assert.ok(status.days.every(d=>d.state==='verified'&&d.reasonCode===null));
  await assert.rejects(readFile(join(root,'paper-weeks','week-a','paper-week-metrics.json')),{code:'ENOENT'});
  const frozen=await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:()=>assert.fail('no reread')});
  assert.equal(frozen.state,'expired');assert.equal(frozen.verifiedDays,5);
  assert.equal(frozen.comparisonState,'unverified');
});
test('v2 reason codes distinguish absent, invalid evidence, temporal gaps and an unobserved expiry without leaks',async t=>{
  const root=await temp(t);
  await writeFile(join(root,'samples',days[0]+'.json'),'{PRIVATE_TOKEN');
  const gap=fixture(days[2]);gap.replay.frames.splice(2,1);await save(root,gap);
  const future=fixture(days[3]);future.recordedAt='2026-12-11T09:00:00.000Z';await save(root,future);
  const result=await runKrxPaperWeek(root,plan,{now:new Date('2026-12-10T08:00:00Z')});
  assert.deepEqual(result.days.map(d=>d.reasonCode),['input-unreadable','file-absent-after-close',
    'incomplete-session-evidence','input-shape-or-time-invalid','before-close']);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_TOKEN|samples/);
  assert.equal(result.comparisonState,'pending');
  const expired=await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:()=>assert.fail('no reread')});
  assert.deepEqual(expired.days.map(d=>d.reasonCode),['input-unreadable','file-absent-after-close',
    'incomplete-session-evidence','input-shape-or-time-invalid','not-observed-before-deadline']);
});
test('a validated legacy final stays immutable and readable after the v2 producer upgrade',async t=>{
  const root=await temp(t);for(const day of days)await save(root,fixture(day));
  await runKrxPaperWeek(root,plan,{now:after});
  const path=join(root,'paper-weeks','week-a','final.json'),frozen=JSON.parse(await readFile(path,'utf8'));
  const original={...frozen.status,version:1,days:frozen.status.days.map(({day,state})=>({day,state}))};
  delete original.comparisonState;
  await writeFile(path,JSON.stringify({...frozen,status:original}));
  const read=()=>assert.fail('a legacy completed run must not be replayed');
  assert.deepEqual(await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read}),original);
});
test('legacy waiting receipt freezes as legacy at deadline without recertifying historical counts',async t=>{
  const root=await temp(t);await save(root,fixture(days[0]));
  const current=await runKrxPaperWeek(root,plan,{now:after});
  const {comparisonState,...fields}=current;
  const original={...fields,version:1,days:fields.days.map(({day,state})=>({day,state}))};
  const progress=join(root,'paper-weeks','week-a','last-status.json');
  const historical=JSON.stringify(original);
  await writeFile(progress,historical);
  const expired=await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:()=>assert.fail('no revalidation after deadline')});
  assert.equal(expired.version,1);assert.equal(expired.state,'expired');assert.equal(expired.verifiedDays,1);
  assert.ok(!Object.hasOwn(expired,'comparisonState'));assert.ok(expired.days.every(row=>!Object.hasOwn(row,'reasonCode')));
  assert.equal(await readFile(progress,'utf8'),historical);
});

test('offline five-session rehearsal recovers a missed local file before expiry, then commits once',async t=>{
  const root=await temp(t),normalized=validateKrxPaperWeekPlan(plan);
  const options={plan:normalized,digest:krxPaperWeekPlanDigest(normalized),now:after};
  const run=iso=>runKrxPaperWeek(root,plan,{now:new Date(iso)});
  const receipt=await run('2026-12-07T06:31:00Z');
  assert.deepEqual(receipt.days.map(x=>x.state),['missing','waiting','waiting','waiting','waiting']);
  await assert.rejects(readCommittedKrxPaperMetrics(root,options),{code:'ENOENT'});
  for(const [i,day] of days.entries()){
    await save(root,fixture(day,i));
    const next=await run(day+'T07:00:00Z');
    assert.equal(next.verifiedDays,i+1);
    assert.equal(next.comparisonState,i===4?'complete':'pending');
  }
  const compared=await readCommittedKrxPaperMetrics(root,options);
  assert.equal(compared.sample,'synthetic');assert.equal(compared.noLiveOrders,true);
  await rm(join(root,'samples'),{recursive:true,force:true});
  const late=await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:()=>assert.fail('frozen run must not read a dropped file')});
  assert.equal(late.state,'complete');assert.equal(late.verifiedDays,5);
  assert.deepEqual(await readCommittedKrxPaperMetrics(root,options),compared);
});

test('a frozen v2 result cannot be published anew after losing or changing sealed synthetic metrics',async t=>{
  const root=await temp(t);for(const [i,day] of days.entries())await save(root,fixture(day,i));
  await runKrxPaperWeek(root,plan,{now:after});
  const folder=join(root,'paper-weeks','week-a');
  const finalPath=join(folder,'final.json'),out=join(root,'paper-week-status.json');
  const marker=join(folder,'paper-week-metrics-commit.json'),metrics=join(folder,'paper-week-metrics.json');
  const prior=await readFile(finalPath),originalMarker=await readFile(marker),originalMetrics=await readFile(metrics);
  await rm(out);
  const check=()=>runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:()=>assert.fail('never replay a frozen week')});
  await rm(marker);
  await assert.rejects(check(),/paper-metrics-unavailable/);
  await assert.rejects(readFile(out),{code:'ENOENT'});
  assert.deepEqual(await readFile(finalPath),prior);
  await writeFile(marker,originalMarker);
  await writeFile(metrics,Buffer.concat([originalMetrics,Buffer.from(' ')]));
  await assert.rejects(check(),/paper-metrics-unavailable/);
  await assert.rejects(readFile(out),{code:'ENOENT'});
  assert.deepEqual(await readFile(finalPath),prior);
  await writeFile(metrics,originalMetrics);
  assert.equal((await check()).state,'complete');
  assert.deepEqual(await readFile(finalPath),prior);
});

test('does not republish a frozen v2 expiry that impossibly still contains a before-close day',async t=>{
  const root=await temp(t),at=new Date(plan.expiresAt),out=join(root,'paper-week-status.json');
  const expired=await runKrxPaperWeek(root,plan,{now:at,read:()=>assert.fail('expiration must not load evidence')});
  assert.equal(expired.state,'expired');
  const finalPath=join(root,'paper-weeks','week-a','final.json');
  const corrupt=JSON.parse(await readFile(finalPath,'utf8'));
  corrupt.status.days[0]={day:days[0],state:'waiting',reasonCode:'before-close'};
  await writeFile(finalPath,JSON.stringify(corrupt));await rm(out);
  await assert.rejects(runKrxPaperWeek(root,plan,{now:at,read:()=>assert.fail('frozen must not load evidence')}),/invalid-final/);
  await assert.rejects(readFile(out),{code:'ENOENT'});
});

test('an expired run does not inherit a v2 progress day claiming verification before the configured close',async t=>{
  const root=await temp(t);
  const beforeClose=new Date(days[0]+'T06:00:00.000Z');
  const progress=await runKrxPaperWeek(root,plan,{now:beforeClose,read:()=>assert.fail('not closed yet')});
  assert.ok(progress.days.every(row=>row.state==='waiting'));
  const modified={...progress,verifiedDays:1,days:[{day:days[0],state:'verified',reasonCode:null},...progress.days.slice(1)]};
  await writeFile(join(root,'paper-weeks','week-a','last-status.json'),JSON.stringify(modified));
  await assert.rejects(runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:()=>assert.fail('expiration must not load evidence')}),/invalid-progress/);
  await assert.rejects(readFile(join(root,'paper-weeks','week-a','final.json')),{code:'ENOENT'});
});


test('crossing expiry during a daily read discards its partial evaluation and freezes only prior saved days',async t=>{
  const root=await temp(t),end=Date.parse(plan.expiresAt),start=end-100;
  await save(root,fixture(days[0]));
  const previous=await runKrxPaperWeek(root,plan,{now:after});
  assert.equal(previous.verifiedDays,1);
  for(const day of days.slice(1))await save(root,fixture(day));
  let at=start;const attempted=[];
  const expired=await runKrxPaperWeek(root,plan,{now:new Date(start),clock:()=>at,
    read:async(path,...args)=>{
      attempted.push(path);
      const value=await readKrxPaperWeekFile(path,...args);
      if(attempted.length===2)at=end;
      return value;
    }});
  assert.equal(attempted.length,2);
  assert.equal(expired.state,'expired');assert.equal(expired.generatedAt,plan.expiresAt);
  assert.equal(expired.verifiedDays,1);
  assert.deepEqual(expired.days.map(x=>x.state),['verified','missing','missing','missing','missing']);
  assert.ok(expired.days.slice(1).every(x=>x.reasonCode==='file-absent-after-close'));
  const dir=join(root,'paper-weeks','week-a');
  assert.equal(JSON.parse(await readFile(join(dir,'last-status.json'),'utf8')).state,'waiting');
  await assert.rejects(readCommittedKrxPaperMetrics(root,{plan:validateKrxPaperWeekPlan(plan),
    digest:krxPaperWeekPlanDigest(validateKrxPaperWeekPlan(plan)),now:new Date(at)}),/unverified|committed|incomplete|metrics/i);
});

test('a deadline reached while reading the final synthetic day cannot seal a five-day result',async t=>{
  const root=await temp(t),end=Date.parse(plan.expiresAt),start=end-100;
  for(const day of days)await save(root,fixture(day));
  let at=start,reads=0;
  const expired=await runKrxPaperWeek(root,plan,{now:new Date(start),clock:()=>at,read:async(path,...args)=>{
    const value=await readKrxPaperWeekFile(path,...args);
    if(++reads===5)at=end;
    return value;
  }});
  assert.equal(reads,5);assert.equal(expired.state,'expired');assert.equal(expired.verifiedDays,0);
  assert.ok(expired.days.every(d=>d.reasonCode==='not-observed-before-deadline'));
  assert.equal(existsSync(join(root,'paper-weeks','week-a','paper-week-metrics.json')),false);
});

test('deadline at the final rename cannot make staged synthetic metrics into a completed record',async t=>{
  const root=await temp(t),end=Date.parse(plan.expiresAt),start=end-100;
  for(const day of days)await save(root,fixture(day));
  const dir=join(root,'paper-weeks','week-a');
  let crossed=false;
  const clock=()=>{
    // The writer created and flushed the temp, but has not renamed it.
    if(readdirSync(dir).some(name=>/^final\.json\..+\.tmp$/.test(name)))crossed=true;
    return crossed?end:start;
  };
  const expired=await runKrxPaperWeek(root,plan,{now:new Date(start),clock});
  assert.equal(crossed,true);assert.equal(expired.state,'expired');assert.equal(expired.verifiedDays,0);
  assert.equal(JSON.parse(await readFile(join(dir,'final.json'),'utf8')).status.state,'expired');
  assert.equal(existsSync(join(dir,'paper-week-metrics-commit.json')),true);
  assert.ok(!readdirSync(dir).some(x=>x.endsWith('.tmp')));
  const normalized=validateKrxPaperWeekPlan(plan);
  await assert.rejects(readCommittedKrxPaperMetrics(root,{plan:normalized,
    digest:krxPaperWeekPlanDigest(normalized),now:new Date(end)}),/unverified|committed|incomplete|metrics/i);
});

test('a backward clock halts fresh evaluation instead of counting it as a rejection',async t=>{
  const root=await temp(t),start=+after;
  let at=start;
  await assert.rejects(runKrxPaperWeek(root,plan,{now:after,clock:()=>at,read:async()=>{
    at=start-1;throw Error('simulated read failure');
  }}),/invalid-clock/);
  await assert.rejects(readFile(join(root,'paper-week-status.json')),{code:'ENOENT'});
});


test('a waiting publication that runs into expiry immediately reconciles the durable partial',async t=>{
  for(const phase of ['before-public-publish','after-public-publish']){
    const root=await temp(t),end=Date.parse(plan.expiresAt),start=end-100;
    await save(root,fixture(days[0]));
    const folder=join(root,'paper-weeks','week-a'),published=join(root,'paper-week-status.json');
    const check=phase==='before-public-publish'?
      ()=>existsSync(join(folder,'last-status.json')):()=>existsSync(published);
    let changed=false;
    const result=await runKrxPaperWeek(root,plan,{now:new Date(start),clock:()=>{
      if(check())changed=true;
      return changed?end:start;
    }});
    assert.equal(changed,true);
    assert.equal(result.state,'expired');
    assert.equal(result.verifiedDays,1);
    assert.equal(result.days[0].state,'verified');
    assert.deepEqual(JSON.parse(await readFile(published,'utf8')),result);
  }
});

test('a restarted paper week cannot erase verified progress when the local clock rolls back across close',async t=>{
  const root=await temp(t),day=days[0];
  await save(root,fixture(day));
  const at=new Date(day+'T06:32:00Z');
  const first=await runKrxPaperWeek(root,plan,{now:at});
  assert.equal(first.verifiedDays,1);
  const dir=join(root,'paper-weeks',plan.weekId),files=[join(dir,'last-status.json'),join(root,'paper-week-status.json'),join(dir,'plan-digest.json')];
  const snapshot=()=>Promise.all(files.map(path=>readFile(path)));
  const original=await snapshot();
  let reads=0;
  for(const moved of [day+'T06:29:00Z',day+'T06:31:59.999Z']){
    await assert.rejects(runKrxPaperWeek(root,plan,{now:new Date(moved),read:()=>{reads++;throw Error('no reads');}}),/^Error: invalid-clock$/);
    assert.equal(reads,0);
    assert.deepEqual(await snapshot(),original);assert.equal(existsSync(join(dir,'final.json')),false);
  }
  const program=`import {runKrxPaperWeek} from ${JSON.stringify(new URL('../lib/krx-paper-week.js',import.meta.url).href)};
    const [root,raw,at]=process.argv.slice(1);let reads=0;
    try{await runKrxPaperWeek(root,JSON.parse(raw),{now:new Date(at),read(){reads++;throw Error('unexpected-read')}})}
    catch(e){console.log(e.message+':'+reads);}`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',program,root,JSON.stringify(plan),day+'T06:29:00Z'],
    {encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(child.status,0,child.stderr);assert.equal(child.stdout.trim(),'invalid-clock:0');
  assert.deepEqual(await snapshot(),original);
  assert.deepEqual(await runKrxPaperWeek(root,plan,{now:at}),first);
  const advanced=await runKrxPaperWeek(root,plan,{now:new Date(day+'T06:33:00Z')});
  assert.equal(advanced.verifiedDays,1);
  assert.equal(advanced.generatedAt,day+'T06:33:00.000Z');
});

test('a valid legacy waiting receipt protects its original bytes; an unrelated plan owns its own clock floor',async t=>{
  const root=await temp(t),at=new Date(days[0]+'T06:32:00Z');
  await save(root,fixture(days[0]));
  const original=await runKrxPaperWeek(root,plan,{now:at});
  const {comparisonState,...fields}=original;
  const legacy=JSON.stringify({...fields,version:1,days:fields.days.map(({day,state})=>({day,state}))},null,2);
  const progress=join(root,'paper-weeks',plan.weekId,'last-status.json'),published=join(root,'paper-week-status.json');
  await writeFile(progress,legacy);await writeFile(published,legacy);
  const before=new Date(+at-180000);
  await assert.rejects(runKrxPaperWeek(root,plan,{now:before}),/^Error: invalid-clock$/);
  assert.equal(await readFile(progress,'utf8'),legacy);assert.equal(await readFile(published,'utf8'),legacy);
  const other=await runKrxPaperWeek(root,{...plan,weekId:'independent'},{now:before,read:()=>assert.fail('too early')});
  assert.equal(other.weekId,'independent');assert.equal(other.verifiedDays,0);
  assert.equal(await readFile(progress,'utf8'),legacy);
});

test('malformed or unbound future-looking progress is not evidence of a clock movement',async t=>{
  const root=await temp(t),at=new Date(days[0]+'T06:32:00Z');
  const result=await runKrxPaperWeek(root,plan,{now:at});
  const dir=join(root,'paper-weeks',plan.weekId),progress=join(dir,'last-status.json'),published=join(root,'paper-week-status.json');
  await writeFile(progress,JSON.stringify({...result,verifiedDays:4}));
  const before=new Date(+at-180000);
  await assert.rejects(runKrxPaperWeek(root,plan,{now:before}),/^Error: invalid-progress$/);
  assert.deepEqual(JSON.parse(await readFile(published,'utf8')),result);
  await writeFile(progress,JSON.stringify(result));await rm(join(dir,'plan-digest.json'));
  await assert.rejects(runKrxPaperWeek(root,plan,{now:before}),/^Error: unbound-progress$/);
  assert.equal(existsSync(join(dir,'plan-digest.json')),false);
  assert.deepEqual(JSON.parse(await readFile(published,'utf8')),result);
});
