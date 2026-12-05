import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {link,lstat,mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {recordDecision} from '../lib/decision-audit.js';

const checkedAt='2026-12-04T00:32:00.000Z',stamp=checkedAt.replaceAll(':','-'),markerName='.round-'+stamp;
const quoteAt='2026-12-04T00:30:00.000Z',now=new Date('2026-12-04T00:36:00.000Z');
const result={checkedAt,claimId:'100-1',rows:[{symbol:'000001',quoteAt,currentBps:500,targetBps:750,
  route:'debate',sector:'synthetic'}]};
const lockDb='.decision-lock.sqlite';
const receipt={claimId:'100-1',packetHash:'a'.repeat(64),claimedSymbols:['000001']};
const opts=beforeRecord=>({freshOnly:true,claimScoped:true,beforeRecord});
const install=(folder,beforeRecord=async()=>receipt,at=now)=>recordDecision(folder,result,at,opts(beforeRecord));
const entries=async folder=>(await readdir(folder)).filter(name=>name.endsWith('.json')).sort();
async function temporary(t){
  const folder=await mkdtemp(join(tmpdir(),'krx-decision-round-'));
  t.after(()=>rm(folder,{recursive:true,force:true,maxRetries:2,retryDelay:50}));
  return folder;
}

async function crashAt(folder,phase,checks){
  const moduleUrl=new URL('../lib/decision-audit.js',import.meta.url).href;
  const child=spawn(process.execPath,['--input-type=module','-e',`
    import fs from 'node:fs/promises';
    import {syncBuiltinESMExports} from 'node:module';
    const [folder,phase]=process.argv.slice(1);
    const parked=()=>{process.stdout.write('ready\\n');return new Promise(()=>setInterval(()=>{},1000));};
    if(phase==='committed'){
      const link=fs.link;
      fs.link=async (...args)=>{await link(...args);await parked();};
      syncBuiltinESMExports();
    }
    const {recordDecision}=await import(${JSON.stringify(moduleUrl)});
    await recordDecision(folder,${JSON.stringify(result)},new Date(${JSON.stringify(now)}),{
      freshOnly:true,claimScoped:true,beforeRecord:async()=>{
        if(phase==='pending')await parked();
        return ${JSON.stringify(receipt)};
      }
    });`,folder,phase],{stdio:['ignore','pipe','ignore'],windowsHide:true});
  const exit=once(child,'exit');
  try {
    const ready=await Promise.race([once(child.stdout,'data').then(([chunk])=>String(chunk).trim()),
      exit.then(()=>null),sleep(5000,null,{ref:false})]);
    assert.equal(ready,'ready');
    await checks();
  }finally{
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    await exit;
  }
}

test('a crash before hard-link publication releases the live decision lock without deleting its file',async t=>{
  const folder=await temporary(t),marker=join(folder,markerName);
  await crashAt(folder,'pending',async()=>{
    assert((await lstat(marker)).isFile());
    assert((await lstat(join(folder,lockDb))).isFile());
    await assert.rejects(install(folder,()=>assert.fail('live lock reached approval')),/저장 중입니다/);
    await assert.rejects(mkdir(marker),{code:'EEXIST'}); // a legacy process cannot enter
    assert.deepEqual(await entries(folder),[]);
  });
  const file=await install(folder);
  assert.equal(JSON.parse(await readFile(file,'utf8')).claimId,'100-1');
  assert.deepEqual(await entries(folder),[stamp+'.claim-100-1.json']);
  assert((await lstat(marker)).isFile());
  await assert.rejects(mkdir(marker),{code:'EEXIST'});
  assert.deepEqual((await readdir(folder)).sort(),[markerName,lockDb,stamp+'.claim-100-1.json'].sort());
});

test('a crash after hard-link publication returns the same immutable ledger without a second approval',async t=>{
  const folder=await temporary(t),names=[stamp+'.claim-100-1.json'];
  await crashAt(folder,'committed',async()=>{
    assert.deepEqual(await entries(folder),names);
    await assert.rejects(install(folder,()=>assert.fail('live lock reached approval')),/저장 중입니다/);
  });
  const original=await readFile(join(folder,names[0]));
  const abandoned=(await readdir(folder)).filter(name=>name.endsWith('.tmp'));
  assert.equal(abandoned.length,1); // hard kill before that child's normal unlink
  assert(abandoned[0].startsWith(names[0]+'.'));
  const replay=await install(folder,()=>assert.fail('idempotent retry asked for approval'),new Date('2026-12-05T00:36:00.000Z'));
  assert.equal(replay,join(folder,names[0]));
  assert.deepEqual(await readFile(replay),original);
  assert.deepEqual(await entries(folder),names);
  assert.deepEqual((await readdir(folder)).sort(),[...names,markerName,lockDb,...abandoned].sort());
});

test('a legacy lock directory and unrecognized lock objects block without altering the ledger or marker',async t=>{
  const home=await temporary(t),legacy=join(home,'legacy'),unknown=join(home,'unknown'),linked=join(home,'linked');
  await Promise.all([legacy,unknown,linked].map(folder=>mkdir(folder)));
  const oldMarker=join(legacy,markerName),unknownMarker=join(unknown,markerName);
  await mkdir(oldMarker);
  const keep=join(oldMarker,'sentinel');await writeFile(keep,'fixture');
  await assert.rejects(install(legacy,()=>assert.fail('legacy lock reached approval')),/이전 방식의 회차 잠금 폴더/);
  assert.equal(await readFile(keep,'utf8'),'fixture');
  assert.deepEqual(await entries(legacy),[]);
  await writeFile(unknownMarker,'PRIVATE_FIXTURE_DATA');
  await assert.rejects(install(unknown),error=>/잠금을 확인할 수 없습니다/.test(error.message)&&!/PRIVATE|krx-decision-round/.test(error.message));
  assert.equal(await readFile(unknownMarker,'utf8'),'PRIVATE_FIXTURE_DATA');
  const ordinary=join(linked,'empty-fixture');await writeFile(ordinary,'');
  await link(ordinary,join(linked,markerName));
  await assert.rejects(install(linked),/잠금을 확인할 수 없습니다/);
  assert.equal((await lstat(ordinary)).nlink,2);
});
