import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const day='2026-12-28',target=['--once',day];
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'stock-vts-once-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const privateRoot=join(root,'.market-desk-private'),dir=join(privateRoot,'kis-vts'),
    kr=join(root,'.market-desk','kr'),scripts=join(root,'scripts');
  for(const folder of [privateRoot,dir,kr,scripts])await mkdir(folder,{mode:0o700,recursive:true});
  const save=(file,x)=>writeFile(file,typeof x==='string'?x:JSON.stringify(x),{mode:0o600});
  const common={version:1,provider:'kis-openapi',validFrom:day,validThrough:day,symbols:['003490'],authorizationRef:'test-only'};
  const grant={...common,scope:'domestic-vts-orders',buy:true,sell:true,cancel:true,cycle:true,cancelProbe:true,
    maxShares:1,maxOrderKrw:60000,cancelAfterSeconds:30};
  await save(join(dir,'orders.json'),grant);
  await save(join(dir,'authorization.json'),{...common,scope:'domestic-vts-readonly-preview',externalModel:false,orders:false});
  await save(join(dir,'account.env'),'KIS_MODE=paper\nKIS_ACCOUNT_PRODUCT=01\nKIS_ACCOUNT_NO=11111111\nKIS_APP_KEY=fixture-key\nKIS_APP_SECRET=fixture-secret');
  await save(join(kr,'calendar.json'),{[day]:{open:'09:00',close:'15:30'}});
  // Only the launcher is copied. Both child executables are inert in this directory.
  const source=await readFile(new URL('../scripts/krx-kis-once.mjs',import.meta.url),'utf8');
  const launcher=join(scripts,'once.mjs');
  await save(launcher,source.replaceAll("from '../lib/","from '"+new URL('../lib/',import.meta.url).href));
  await save(join(scripts,'krx-check.mjs'),"if(process.argv[2]!=='universe')process.exit(1);console.log(JSON.stringify({mode:'universe'}));");
  await save(join(scripts,'krx-kis-vts.mjs'),[
    "if(process.argv.slice(2).join(' ')!=='cycle 003490 --paper-orders'||process.env.KIS_MODE!=='paper')process.exit(1);",
    "const legs=['buy','sell','buy'].map((side,n)=>({side,balanceMatched:true,filledShares:n===2?0:1,cancelledShares:n===2?1:0}));",
    "console.log(JSON.stringify({mode:'cycle',environment:'paper',liveTrading:false,orderPosts:3,cancelPosts:1,",
    "roundTripComplete:true,cancellationVerified:true,retainedShares:0,legs}));"
  ].join('\n'));
  const run=(args=target,time='10:10:00',mode='paper')=>{
    const hook="import os from 'node:os';import {syncBuiltinESMExports} from 'node:module';"+
      "os.homedir=()=>process.env.TEST_ROOT;syncBuiltinESMExports();const D=Date,ms=D.parse('"+day+'T'+time+"+09:00');"+
      "globalThis.Date=class extends D { constructor(...a){super(...(a.length?a:[ms]));}static now(){return ms;} };";
    const r=spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(hook),launcher,...args],{
      cwd:root,encoding:'utf8',timeout:30000,windowsHide:true,env:{TEST_ROOT:root,KIS_MODE:mode,
        ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}});
    assert.doesNotMatch(r.stdout+r.stderr,/fixture-key|fixture-secret|11111111/);
    assert.ok(r.stdout,r.stderr);
    return JSON.parse(r.stdout);
  };
  return {run,dir,kr,save,grant};
}

test('scheduled rehearsal checks local input, runs once inside its window and records the three legs',async t=>{
  const {run,dir}=await fixture(t);
  assert.equal(run(['--check']).state,'configured-locally');
  assert.equal(run(target,'10:09:59').reason,'outside-once-window');
  assert.equal(run(target,'10:30:00').reason,'outside-once-window');
  assert.equal(run(['--once','2026-12-29']).reason,'invalid-arguments');
  const first=run();
  assert.equal(first.state,'passed',first.reason);
  assert.equal(run().reason,'already-claimed-or-unwritable');
  assert.equal(JSON.parse(await readFile(join(dir,day+'-result.json'),'utf8')).report.legs.length,3);
});

test('scheduled rehearsal refuses real mode, stops and widened limits before starting a child',async t=>{
  const {run,dir,save,grant,kr}=await fixture(t);
  assert.equal(run(['--check'],'10:10:00','real').reason,'paper-only');
  await save(join(dir,'orders.json'),{...grant,maxShares:2});
  assert.equal(run(['--check']).reason,'permission-invalid');
  await save(join(kr,'KIS.STOP'),'stop');
  assert.equal(run().reason,'stop-switch');
  assert.ok((await readdir(dir)).includes(day+'.started'));
});
