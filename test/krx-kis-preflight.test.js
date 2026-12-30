import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {link,mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {inspectKisSetup,runKisVtsPreflight} from '../lib/krx-kis-preflight.js';
import {syntheticKisTransport} from '../lib/krx-kis-demo.js';
import {parseKisJson} from '../lib/krx-kis-input.js';
import {writeSyntheticKisDecision} from '../lib/krx-kis-synthetic-decision.js';
import {scanKisFixture} from './fixtures/krx-kis-scanner.js';

const grant={version:1,provider:'kis-openapi',scope:'domestic-vts-readonly-preview',authorizationRef:'FIXTURE-NOT-PERMISSION',
  validFrom:'2026-12-04',validThrough:'2026-12-04',symbols:['005930'],orders:false,externalModel:false};
const mockEnv=['KIS_MODE=paper','KIS_ACCOUNT_PRODUCT=01','KIS_ACCOUNT_NO=00000000',
  'KIS_APP_KEY=fixture-public','KIS_APP_SECRET=fixture-private'].join('\n');
const save=(path,s)=>writeFile(path,s,{mode:0o600});
const safe=value=>assert.doesNotMatch(JSON.stringify(value),
  /fixture-|FIXTURE-NOT|00000000|offline-fixture|token|holdings|accountValuation|depositKrw|CANO|authorizationRef|\.env/);

async function setup(t,{side='buy',demo=false}={}){
  let data;
  if(demo){
    const root=await mkdtemp(join(tmpdir(),'krx-kis-local-')),folder=join(root,'kr');
    t.after(()=>rm(root,{recursive:true,force:true}));
    await mkdir(folder);
    data={root,folder,...await writeSyntheticKisDecision(folder)};
  }else data=await scanKisFixture(t,side);
  const {folder,decisionName,now,root}=data;
  const privateRoot=join(root,'.market-desk-private'),dir=join(privateRoot,'kis-vts');
  await mkdir(privateRoot,{mode:0o700});
  await mkdir(dir,{mode:0o700});
  const authorization=join(dir,'authorization.json'),credentials=join(dir,'account.env');
  await save(authorization,JSON.stringify(grant));
  await save(credentials,mockEnv);
  const {fetcher,calls}=syntheticKisTransport(side);
  const inspect=()=>inspectKisSetup({folder,privateRoot,now,decisionName});
  const run=(options={})=>runKisVtsPreflight({folder,privateRoot,decisionName,readVts:true,now:()=>now,
    fetcher,pause:async()=>{},...options});
  return {...data,dir,privateRoot,authorization,credentials,inspect,run,calls,fetcher};
}

test('real scanner, claim, validation, gated VTS reads and preview agree under a simulated transport',async t=>{
  for(const side of ['buy','sell']){
    const s=await setup(t,{side});
    const setupStatus=await s.inspect();
    assert.equal(setupStatus.state,'local-checks-passed');
    assert.equal(setupStatus.credentialRead,false);
    assert.deepEqual(s.calls,[]);
    const view=await s.run();
    safe(view);
    assert.equal(view.state,'preview',JSON.stringify(view));
    assert.equal(view.source,'vts-readonly');
    assert.equal(view.lossHistoryChecked,false);
    assert.equal(view.submission,false);assert.equal(view.liveTrading,false);
    assert.equal(view.networkRequests,8);
    assert.deepEqual(view.intent,{checkedAt:'2026-12-04T02:02:00.000Z',symbol:'005930',side,shares:4,limitKrw:70000});
    assert.deepEqual(s.calls,['oauth','VTTC8434R','VTTC0081R','FHKST01010100','FHKST01010200','FHKST03010200','VTTC8908R','VTTC8908R']);
    assert.deepEqual((await readdir(s.dir)).sort(),['account.env','authorization.json','read-2026-12-04.once']);
    assert.equal((await readFile(join(s.dir,'read-2026-12-04.once'),'utf8')).trim(),s.now.toISOString());
    assert.equal((await s.run()).reason,'read-limit');
    assert.deepEqual((await s.inspect()).blockers,['read-limit']);
    assert.equal(s.calls.length,8);
  }
});

test('a synthetic decision is never permission to contact VTS, even with local files and opt-in',async t=>{
  const s=await setup(t,{demo:true});
  assert.deepEqual((await s.inspect()).blockers,['synthetic-decision']);
  assert.equal((await s.run()).reason,'synthetic-decision');
  assert.equal((await s.run({readVts:false})).reason,'explicit-vts-read-required');
  assert.equal((await s.run({decisionName:'../'+s.decisionName})).reason,'decision-unverified');
  assert.equal((await s.run({fetcher:undefined})).reason,'explicit-vts-read-required');
  assert.equal(s.calls.length,0);
});

test('local consent, environment, data scope and stop switch are closed by default',async t=>{
  const s=await setup(t);
  const raw=JSON.stringify(grant);
  for(const name of ['validThrough','v\\u0061lidThrough']){
    await save(s.authorization,'{"'+name+'":"2026-12-03",'+raw.slice(1));
    assert.equal((await s.run()).reason,'grant-invalid');
  }
  for(const [change,reason] of [
    [{orders:true},'grant-invalid'],[{externalModel:true},'grant-invalid'],[{scope:'other'},'grant-invalid'],
    [{authorizationRef:'non-public\nnote'},'grant-invalid'],[{authorizationRef:'  '},'grant-invalid'],
    [{authorizationRef:'<본인이 확인한 계약과 범위의 로컬 참조>'},'grant-invalid'],
    [{symbols:['005930','005930']},'grant-invalid'],[{symbols:['000660']},'symbol-unapproved'],
    [{validFrom:'2026-02-30'},'grant-invalid'],[{validFrom:'2026-11-01',validThrough:'2026-12-03'},'grant-outside-period'],
    [{KIS_APP_KEY:'fixture-leak'},'grant-invalid']
  ]){
    await save(s.authorization,JSON.stringify({...grant,...change}));
    const report=await s.run();safe(report);assert.equal(report.reason,reason);
  }
  await save(s.authorization,JSON.stringify(grant));
  for(const bad of [mockEnv.replace('paper','real'),mockEnv.replace('PRODUCT=01','PRODUCT=03'),
    mockEnv.replace('fixture-private','<secret>'),mockEnv.replace('fixture-public','"public"'),
    mockEnv+'\nKIS_MODE=paper',mockEnv+'\nKIS_URL=https://example.invalid',mockEnv.replace('KIS_APP_SECRET','other')]){
    await save(s.credentials,bad);
    assert.equal((await s.inspect()).state,'local-checks-passed','status does not parse credentials');
    const report=await s.run();safe(report);assert.equal(report.reason,'private-config-invalid');
  }
  await save(s.credentials,mockEnv);
  await link(s.credentials,join(s.root,'unexpected-copy'));
  assert.equal((await s.run()).reason,'private-config-invalid');
  await save(join(s.folder,'KIS.STOP'),'');
  assert.equal((await s.run()).reason,'stop-switch');
  assert.equal(s.calls.length,0);
});

test('concurrent preflight runs cannot both call the OAuth endpoint',async t=>{
  const s=await setup(t);
  const reports=await Promise.all([s.run(),s.run(),s.run()]);
  assert.deepEqual(reports.map(r=>r.reason??r.state).sort(),['preview','read-limit','read-limit']);
  assert.equal(s.calls.filter(x=>x==='oauth').length,1);
});

// Run the exact CLI in independent processes. Trap all sockets before importing
// it. The in-memory VTS supplies the protocol, clock and pacing only to tests.
async function offlineCli(){
  const os=(await import('node:os')).default;
  const timers=(await import('node:timers/promises')).default;
  const {syncBuiltinESMExports}=await import('node:module');
  const {Socket}=await import('node:net');
  let forbidden=0,ms=Date.parse('2026-12-04T02:04:00Z');
  const D=Date;
  globalThis.Date=class extends D{
    constructor(...args){super(...(args.length?args:[ms]));}
    static now(){return ms;}
  };
  Socket.prototype.connect=()=>{forbidden++;throw Error('No network permitted');};
  os.homedir=()=>process.env.MARKET_DESK_DIR;
  timers.setTimeout=async n=>{assertPace(n);ms+=n;};
  function assertPace(n){if(n!==1100){forbidden++;throw Error('Wrong pacing');}}
  syncBuiltinESMExports();
  const {syntheticKisTransport}=await import(process.env.FIXTURE_URL);
  const {calls,fetcher}=syntheticKisTransport();
  globalThis.fetch=fetcher;
  process.on('exit',()=>{
    const expected=process.exitCode===2?0:8;
    if(forbidden||calls.length!==expected)process.exitCode=88;
  });
}

test('four CLI processes share one private KST attempt and only one completes all eight simulated calls',async t=>{
  const s=await setup(t);
  const preload=join(s.root,'network-disabled.mjs');
  await save(preload,'await ('+offlineCli.toString()+')();');
  const cli=fileURLToPath(new URL('../scripts/krx-kis.mjs',import.meta.url));
  const env={MARKET_DESK_DIR:s.root,FIXTURE_URL:new URL('../lib/krx-kis-demo.js',import.meta.url).href,
    KIS_MODE:'real',HOME:s.root,USERPROFILE:s.root,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})};
  function start(){
    return new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['--import',pathToFileURL(preload).href,cli,'preflight',s.decisionName,'--read-vts'],
        {cwd:s.root,env,windowsHide:true,timeout:15_000});
      let stdout='',stderr='';
      child.stdout.on('data',chunk=>{stdout+=chunk;});
      child.stderr.on('data',chunk=>{stderr+=chunk;});
      child.on('error',reject);
      child.on('close',code=>resolve({code,stdout,stderr}));
    });
  }
  const runs=await Promise.all(Array.from({length:4},start));
  assert.deepEqual(runs.map(r=>r.code).sort(),[0,2,2,2]);
  const reports=runs.map(r=>{safe(r.stdout+r.stderr);return JSON.parse(r.stdout);});
  assert.deepEqual(reports.map(r=>r.reason??r.state).sort(),['preview','read-limit','read-limit','read-limit']);
  assert.equal(reports.reduce((sum,r)=>sum+r.networkRequests,0),8);
  assert.ok(reports.every(r=>!r.submission&&!r.liveTrading));
  assert.equal(reports.find(r=>r.intent).intent.shares,4);
  assert.deepEqual((await s.inspect()).blockers,['read-limit']);
});

test('revoking the original scanner data permission also blocks before authentication',async t=>{
  const s=await setup(t),file=join(s.folder,'feed-access.json'),raw=await readFile(file,'utf8');
  for(const change of [{validThrough:'2026-12-03'},{validThrough:['2026-12-04']},{scope:'unknown'},{authorizationRef:'<local-ref>'}]){
    await save(file,JSON.stringify({...JSON.parse(raw),...change}));
    assert.equal((await s.run()).reason,'source-permission-unconfirmed');
  }
  await save(file,'{"validThrough":"2026-12-01",'+raw.slice(1));
  assert.equal((await s.run()).reason,'source-permission-unconfirmed');
  assert.equal(s.calls.length,0);
});

const newFiling={symbol:'005930',filingId:'20261204999998',corpCode:'99999999',publishedDate:'2026-12-04',title:'유상증자결정'};
async function updateDisclosures(s,change){
  const path=join(s.folder,'disclosures','2026-12-04.json'),data=JSON.parse(await readFile(path,'utf8'));
  data.checkedAt='2026-12-04T02:03:30.000Z';
  change(data);
  await save(path,JSON.stringify(data));
}
test('new OpenDART evidence after the decision prevents an increase before OAuth but never forces a sale',async t=>{
  for(const side of ['buy','sell']){
    const s=await setup(t,{side});
    await updateDisclosures(s,d=>d.currentMaterial.push(newFiling));
    if(side==='sell'){
      assert.equal((await s.inspect()).state,'local-checks-passed');
      assert.equal((await s.run()).intent.side,'sell');
      continue;
    }
    assert.deepEqual((await s.inspect()).blockers,['dilution']);
    assert.equal((await s.run()).reason,'dilution');
    await updateDisclosures(s,d=>{d.currentMaterial.pop();d.alerts=[newFiling];});
    assert.equal((await s.run()).reason,'dilution');
    await updateDisclosures(s,d=>{d.alerts=[];d.conflicts=['005930'];});
    assert.equal((await s.run()).reason,'dilution-unverified');
    await updateDisclosures(s,d=>{d.conflicts=[];d.checkedAt='2026-12-04T02:05:00.000Z';});
    assert.equal((await s.run()).reason,'dilution-unverified');
    await updateDisclosures(s,d=>{d.currentMaterial.push({...newFiling,symbol:'000660'});});
    assert.equal((await s.inspect()).state,'local-checks-passed');
    const backfill=join(s.folder,'disclosures','dilution-backfill.json');
    await save(backfill,JSON.stringify({version:1,source:'OpenDART',scope:'dilutive-filings-only',
      from:'2026-10-01',to:'2026-12-04',checkedAt:'2026-12-04T02:03:40.000Z',complete:true,
      conflicts:[],count:1,filings:[newFiling]}));
    assert.equal((await s.run()).reason,'dilution');
    await save(backfill,'{"complete":true,"complete":false}');
    assert.equal((await s.run()).reason,'dilution-unverified');
    assert.equal(s.calls.length,0);
  }
});

test('new local share counts must not evade the existing dilution rule after a claim',async t=>{
  const s=await setup(t),directory=join(s.folder,'shares');
  await mkdir(directory,{recursive:true});
  const put=(day,n)=>save(join(directory,day+'.json'),JSON.stringify({
    version:1,source:'한국투자증권 종목 마스터',day,shares:{'005930':n}}));
  await put('2026-12-03',10000);await put('2026-12-04',10099);
  assert.equal((await s.inspect()).state,'local-checks-passed');
  await put('2026-12-04',10100);
  assert.equal((await s.run()).reason,'dilution');
  await put('2026-12-04',0);
  assert.equal((await s.run()).reason,'dilution-unverified');
  await put('2026-12-04',10000);
  await link(join(directory,'2026-12-03.json'),join(s.root,'unexpected-count-copy'));
  assert.equal((await s.run()).reason,'dilution-unverified');
  assert.equal(s.calls.length,0);
});

test('pending disclosure work and incomplete or linked evidence cannot certify an increase',async t=>{
  const s=await setup(t),path=join(s.folder,'disclosures');
  for(const lock of ['.poll','.backfill']){
    const file=join(path,lock);
    await mkdir(file);
    assert.equal((await s.run()).reason,'dilution-unverified');
    await rm(file,{recursive:true});
  }
  await updateDisclosures(s,d=>d.complete=false);
  assert.equal((await s.run()).reason,'dilution-unverified');
  await updateDisclosures(s,d=>d.complete=true);
  await link(join(path,'2026-12-04.json'),join(s.root,'extra-record'));
  assert.equal((await s.run()).reason,'dilution-unverified');
  assert.equal(s.calls.length,0);
});

test('a filing written while VTS is replying invalidates the attempt, even after the final GET',async t=>{
  for(const after of [2,8]){
    const s=await setup(t);
    const view=await s.run({fetcher:async(...args)=>{
      const response=await s.fetcher(...args);
      if(s.calls.length===after)await updateDisclosures(s,d=>d.currentMaterial.push(newFiling));
      return response;
    }});
    assert.equal(view.reason,'inputs-changed');
    assert.equal(view.networkRequests,after);
    assert.equal(view.intent,undefined);
    assert.equal((await s.run()).reason,'dilution');
    assert.equal(s.calls.length,after);
  }
});

test('all input keys must survive parsing, including escaped and nested members',()=>{
  const original={a:'text with "quoted": keys, \\ \n and :',b:[{a:1},{a:2}],c:{'한글':true}};
  assert.deepEqual(parseKisJson(JSON.stringify(original)),original);
  for(const raw of ['{"a":1,"a":2}','[{"a":1,"\\u0061":2}]','{"a":{"b":"c"},"a":{}}','{"":{"":1,"":2}}'])
    assert.throws(()=>parseKisJson(raw),/Duplicate JSON key/);
});

test('current master, original claim, scale receipt and local controls fail closed before the first read',async t=>{
  const s=await setup(t),path=name=>join(s.folder,name),master=path('universe.json');
  const raw=await readFile(master,'utf8'),scalePath=path('scale-confirmations');
  for(const [file,reason] of [[master,'master-invalid'],[path('decisions/'+s.decisionName),'decision-unverified'],
    [path('2026-12-04/claims/'+s.claimId+'.json'),'decision-unverified'],
    [join(scalePath,(await readdir(scalePath))[0]),'decision-unverified']]){
    const original=await readFile(file,'utf8');
    await save(file,JSON.stringify({...JSON.parse(original),synthetic:true}));
    assert.equal((await s.run()).reason,reason);
    await save(file,original);
  }
  for(const [edit,reason] of [
    [u=>u.dates.KOSDAQ='2026-12-03','master-date-mismatch'],
    [u=>u.listings.find(x=>x.symbol==='005930').entryBlock='당일 이상급등 상태 미확인','master-ineligible'],
    [u=>u.listings.find(x=>x.symbol==='005930').symbol='005931','master-ineligible']
  ]){
    const u=JSON.parse(raw);edit(u);await save(master,JSON.stringify(u));
    assert.equal((await s.run()).reason,reason);
  }
  await save(master,raw);
  const command=path('operator-command.json'),calendar=path('calendar.json');
  await save(command,'{"version":1,"mode":"observe-only","m\\u006fde":"normal","untilDate":null,"note":""}');
  assert.equal((await s.run()).reason,'decision-unverified');
  await save(command,'{"version":1,"mode":"normal","untilDate":null,"note":""}');
  await save(calendar,'{"2026-12-04":null,"2026-12-04":{"open":"09:00","close":"15:30"}}');
  assert.equal((await s.run()).reason,'calendar-invalid');
  await save(calendar,'{"2026-12-04":{"open":"09:00","close":"15:30"}}');
  assert.equal((await s.inspect()).state,'local-checks-passed');
  await link(calendar,join(s.root,'calendar-link'));
  assert.equal((await s.run()).reason,'calendar-invalid');
  assert.equal(s.calls.length,0);
});

test('failure after reserving a daily attempt never retries or returns secrets',async t=>{
  const s=await setup(t);
  const view=await s.run({fetcher:async()=>{throw Error('fixture-private 00000000');}});
  safe(view);
  assert.equal(view.reason,'vts-auth');
  assert.equal(view.networkRequests,1);
  assert.equal((await s.run()).reason,'read-limit');
  assert.equal(s.calls.length,0);
});

test('a stop, grant or account change between requests halts further calls, including after the last GET',async t=>{
  for(const [after,mutate] of [
    [1,s=>save(join(s.folder,'KIS.STOP'),'')],
    [2,s=>save(s.authorization,JSON.stringify({...grant,authorizationRef:'changed'}))],
    [3,s=>save(s.credentials,mockEnv.replace('fixture-private','changed'))],
    [4,s=>save(join(s.folder,'positions.json'),'{"005930":100}')],
    [5,s=>save(join(s.dir,'read-2026-12-04.once'),'changed')],
    [6,async s=>{
      const path=join(s.folder,'universe.json'),master=JSON.parse(await readFile(path,'utf8'));
      master.listings[0].previousVolume++;
      await save(path,JSON.stringify(master));
    }],
    [7,s=>save(join(s.folder,'feed-access.json'),'{}')],
    [8,s=>save(join(s.folder,'calendar.json'),'{"2026-12-04":null}')]
  ]){
    const s=await setup(t);
    const view=await s.run({fetcher:async(...args)=>{
      const response=await s.fetcher(...args);
      if(s.calls.length===after)await mutate(s);
      return response;
    }});
    safe(view);
    assert.equal(view.reason,'inputs-changed');
    assert.equal(view.networkRequests,after);
    assert.equal(s.calls.length,after);
    assert.equal(Object.hasOwn(view,'intent'),false);
  }
});
