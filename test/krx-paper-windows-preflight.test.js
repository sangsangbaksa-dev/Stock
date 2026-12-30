import test from 'node:test';
import assert from 'node:assert/strict';
import {win32 as path,join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {checkKrxWindowsPaperLocalRoot,checkKrxWindowsPaperPaths,guardKrxWindowsPaperOutputs,
  makeKrxWindowsPaperEvidenceReader,makeKrxWindowsPaperProbeTrace,prepareKrxWindowsPaperInvocation} from '../lib/krx-paper-windows-preflight.js';
import {runKrxPaperWeek,validateKrxPaperWeekPlan} from '../lib/krx-paper-week.js';

const basePath='C:\\Stock fixture',root='D:\\Paper fixture\\kr';
const days=['2025-01-06','2025-01-07','2025-01-08','2025-01-09','2025-01-10'];
const raw={version:1,kind:'krx-paper-week-plan',weekId:'runtime-reader-fixture',expiresAt:'2025-01-11T00:00:00.000Z',
  evidenceDirectory:'inputs',calendar:Object.fromEntries(days.map(d=>[d,{open:'09:00',close:'15:30'}]))};
const plan=validateKrxPaperWeekPlan(raw);
const reply=request=>({version:1,kind:'krx-paper-path-result',paths:request.paths.map(x=>({
  key:x.key,state:x.allowMissing?x.role==='file'?'missing':'missing-allowed':'ready',
  path:path.resolve(request.base,x.path,x.child??'.'),
}))});
const exchange=(capture=[])=>async request=>{capture.push(request);return reply(request);};
const safeRefusal=error=>error.message==='non-local-path';

test('local-root checker needs no plan and canonicalizes only its checked, raw requested location',async()=>{
  const capture=[];
  const checked=await checkKrxWindowsPaperLocalRoot('D:\\Paper fixture',{basePath,allowMissing:true,child:'kr',exchange:exchange(capture)});
  assert.equal(checked,root);
  assert.deepEqual(capture[0].paths,[{key:'root',path:'D:\\Paper fixture',role:'directory',allowMissing:true,child:'kr'}]);
});

test('the current inherited data path, not environment files or an old task argument, enters Windows preflight',async()=>{
  const capture=[];
  const result=await prepareKrxWindowsPaperInvocation('plans\\주간 plan.json','D:\\Paper fixture',{basePath,exchange:exchange(capture)});
  assert.equal(result.manifest,'C:\\Stock fixture\\plans\\주간 plan.json');
  assert.equal(result.root,root);
  assert.equal(capture[0].paths[1].path,'plans\\주간 plan.json');
  assert.equal(capture[0].paths[2].path,'D:\\Paper fixture');
  await prepareKrxWindowsPaperInvocation('plans\\one.json',undefined,{basePath,exchange:exchange(capture)});
  assert.equal(capture[1].paths[2].path,'.market-desk');
});

test('probe unavailable or misleading reply refuses paths without accepting a fallback directory',async()=>{
  const blocked=async req=>{
    const ans=reply(req);ans.paths[2]={key:'root',state:'unreadable',path:null};return ans;
  };
  await assert.rejects(()=>prepareKrxWindowsPaperInvocation('plan.json','Z:paper',{basePath,exchange:blocked}),safeRefusal);
  const forged=async req=>{const ans=reply(req);ans.paths[0].path='C:\\another place';return ans;};
  await assert.rejects(()=>checkKrxWindowsPaperLocalRoot('D:\\Paper fixture',{basePath,exchange:forged}),safeRefusal);
  await assert.rejects(()=>checkKrxWindowsPaperPaths([{key:'root',path:'C:\\x',role:'directory',allowMissing:false}],
    {basePath,exchange:async()=>{throw Error('private path hidden');}}),safeRefusal);
});

test('a missing plan is reported only after its location and the data root are verified',async()=>{
  const probe=async change=>prepareKrxWindowsPaperInvocation('plan.json',root,{basePath,exchange:async req=>{
    const ans=reply(req);ans.paths[1].state='missing';change(ans.paths);return ans;
  }});
  await assert.rejects(probe(()=>{}),e=>e.code==='ENOENT'&&e.path===path.join(basePath,'plan.json'));
  await assert.rejects(probe(rows=>{rows[1].path=path.join(basePath,'other.json');}),safeRefusal);
  await assert.rejects(probe(rows=>{rows[2].state='unreadable';}),safeRefusal);
});

test('output gate covers lock sidecars and manifest-bound receipts but never probes fresh evidence',async()=>{
  const capture=[];
  await guardKrxWindowsPaperOutputs(root,plan,{basePath,exchange:exchange(capture)});
  const requested=capture[0].paths.map(x=>x.path);
  assert(requested.includes(path.join(root,'paper-weeks','.scheduler-lock.sqlite-shm')));
  assert(requested.includes(path.join(root,'paper-weeks',plan.weekId,'plan-digest.json')));
  assert(requested.includes(path.join(root,'paper-weeks',plan.weekId,'paper-week-metrics-commit.json')));
  assert(!requested.some(x=>x.includes('inputs')||days.some(d=>x.includes(d))));
});

test('evidence guard checks only the requested planned day and stops before or during expiry',async()=>{
  let probes=0,reads=0,now=plan.expires-1000;
  const value=path.join(root,'inputs',days[0]+'.json'),rows=[];
  const evidence=makeKrxWindowsPaperEvidenceReader(root,plan,async(name)=>{reads++;return name;},
    {basePath,now:()=>now,exchange:async request=>{probes++;rows.push(request);return reply(request);}});
  assert.equal(await evidence(value),value);
  assert.deepEqual(rows[0].paths.map(x=>x.path),[path.join(root,'inputs'),value,path.join(root,days[0])]);
  await assert.rejects(()=>evidence(path.join(root,'private-file.json')),safeRefusal);
  now=plan.expires;
  await assert.rejects(()=>evidence(value),safeRefusal);
  assert.equal(probes,1);assert.equal(reads,1);
  now=plan.expires-1;
  const delayed=makeKrxWindowsPaperEvidenceReader(root,plan,()=>assert.fail('expired file was read'),
    {basePath,now:()=>now,exchange:async request=>{now=plan.expires;return reply(request);}});
  await assert.rejects(()=>delayed(value),safeRefusal);
});

test('the shared evidence cutoff is checked before a probe and passed unchanged to the bounded read',async()=>{
  const value=path.join(root,'inputs',days[0]+'.json'),sentinel=Error('evaluation deadline');
  let expired=true,probes=0,reads=0;
  const beforeRead=()=>{if(expired)throw sentinel;};
  const guarded=makeKrxWindowsPaperEvidenceReader(root,plan,async(file,max,sha,check)=>{
    reads++;
    assert.deepEqual([file,max,sha,check],[value,321,'sha-fixture',beforeRead]);
    expired=true;
    return 'late fixture';
  },{basePath,now:()=>plan.expires-1,exchange:async request=>{probes++;return reply(request);}});
  await assert.rejects(()=>guarded(value,321,'sha-fixture',beforeRead),error=>error===sentinel);
  assert.equal(probes,0);assert.equal(reads,0);
  expired=false;
  await assert.rejects(()=>guarded(value,321,'sha-fixture',beforeRead),error=>error===sentinel);
  assert.equal(probes,1);assert.equal(reads,1);
});

test('Windows metadata success or refusal at the cutoff preserves the shared deadline sentinel',async()=>{
  const value=path.join(root,'inputs',days[0]+'.json'),sentinel=Error('evaluation deadline');
  for(const deny of [false,true]){
    let now=plan.expires-1;
    const beforeRead=()=>{if(now>=plan.expires)throw sentinel;};
    const guarded=makeKrxWindowsPaperEvidenceReader(root,plan,()=>assert.fail('late evidence body'),
      {basePath,now:()=>now,exchange:async request=>{
        now=plan.expires;
        if(deny)throw Error('metadata probe refused');
        return reply(request);
      }});
    await assert.rejects(()=>guarded(value,undefined,undefined,beforeRead),error=>error===sentinel);
  }
});

test('an expired evaluation never invokes the freshly gated evidence callback',async()=>{
  const temporary=await mkdtemp(join(tmpdir(),'paper-runtime-preflight-fixture-'));
  try {
    const evidence=makeKrxWindowsPaperEvidenceReader(root,plan,()=>assert.fail('expired input was read'),
      {basePath,now:()=>plan.expires,exchange:()=>assert.fail('expired input was probed')});
    const result=await runKrxPaperWeek(temporary,raw,{now:new Date(plan.expires),read:evidence});
    assert.equal(result.state,'expired');
    assert.equal(result.verifiedDays,0);
  }finally{await rm(temporary,{recursive:true,force:true});}
});

test('hosted diagnostic parsing retains only bounded approved protocol phases and states',()=>{
  const trace=makeKrxWindowsPaperProbeTrace();
  trace.mark('spawned');trace.mark('requestFlushed');trace.mark('arbitrary-private-field');
  trace.add(Buffer.from('KRX-PROBE:helper-ent'));
  trace.add(Buffer.from('ered\r\nignored C:\\private\\secret token\r\nKRX-PROBE:private-user-id\r\n'));
  assert.equal(trace.snapshot().phase,'helper-entered');
  trace.add(Buffer.from('KRX-PROBE:static-import-done\r\nKRX-PROBE:stdin-wait\r\n'+'a'.repeat(4096)+'\r\nKRX-PROBE:response-written\r\n'));
  const actual=trace.snapshot();
  assert.equal(actual.phase,'stdin-wait');assert.equal(actual.capped,true);
  assert.equal(actual.spawned,true);assert.equal(actual.requestFlushed,true);
  assert.equal(actual.responseValidated,false);
  assert.doesNotMatch(JSON.stringify(actual),/private|secret|token/);
});

test('earliest hosted phase markers remain distinct from stdin and OS drive checks',()=>{
  const trace=makeKrxWindowsPaperProbeTrace();
  for(const marker of ['os-check-start','os-confirmed','system-modules-fix-start','system-modules-fixed',
    'static-path-start','static-path-ready','static-import-start','static-import-done']){
    trace.add(Buffer.from('KRX-PROBE:'+marker+'\n'));
    assert.equal(trace.snapshot().phase,marker);
    assert.equal(trace.snapshot().stdoutSeen,false);
  }
});
