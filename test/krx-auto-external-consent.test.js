import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {krxReviewPolicy} from '../public/trade-case.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxEntryPolicy} from '../lib/krx-universe.js';

const date='2026-12-04',normalCheckedAt=date+'T00:32:00.000Z',quoteAt=date+'T00:30:00.000Z',symbol='9F0001';
const cli=fileURLToPath(new URL('../scripts/krx-auto.mjs',import.meta.url));
const fixtureGrant={version:1,provider:'naver-stock',scope:'automated-quotes-and-news-analysis',
  authorizationRef:'local-record-for-synthetic-fixture',validThrough:date,claudeUseApproved:true};
async function prepare(t,{grant=fixtureGrant,revocation,mutation}={}){
  const checkedAt=mutation==='late-slot'?date+'T00:59:59.900Z':normalCheckedAt;
  const root=await mkdtemp(join(tmpdir(),'krx-model-scope-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,'kr'),daily=join(folder,date),file=join(daily,'0030Z.json'),approval=join(folder,'feed-access.json');
  const fake=join(root,'must-never-run.exe'),preload=join(root,'fixture.mjs'),log=join(root,'call-log');
  await mkdir(daily,{recursive:true});
  const put=(path,v)=>writeFile(path,JSON.stringify(v),{mode:0o600});
  if(grant!==null)await put(approval,grant);
  await put(join(folder,'positions.json'),{[symbol]:800});
  const update=mutation==='late-holdings'?{[symbol]:0}:mutation==='late-command'?
    {version:1,mode:'observe-only',untilDate:date,note:''}:{version:1,mode:'normal',untilDate:null,note:'새 가상 메모'};
  const installFile=join(root,'new-command.json');
  if(mutation==='late-command'||mutation==='late-memo')await put(installFile,update);
  if(mutation==='late-memo')await put(join(folder,'operator-command.json'),{...update,note:'이전 가상 메모'});
  await put(join(folder,date+'-usage.json'),{checkedAt,sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0});
  await put(file,{mode:'full',budgetPolicy:krxBudgetId,reviewPolicy:krxReviewPolicy,review:[symbol],
    portfolioBaseline:{version:1,source:'configured',symbols:[symbol]},facts:[{symbol,fresh:true,move:.021}],
    daily:[{symbol,sessions:25}],roundTripCostBps:{[symbol]:20},universe:{dates:{KOSPI:date}},
    entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day:date,block:null}},
    draft:{version:1,market:'KRX',reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,
      rows:[{symbol,route:'skip',currentBps:800,quoteAt,listingMarket:'KOSPI'}]}});
  const checkCLI=fileURLToPath(new URL('../scripts/krx-check.mjs',import.meta.url));
  const commandCLI=fileURLToPath(new URL('../scripts/krx-command.mjs',import.meta.url));
  const rootHash=createHash('sha256').update(await readFile(file)).digest('hex');
  // This preload is confined to the spawned test CLI. It replaces fresh acquisition
  // and Claude transport with inert synthetic responses, not a production override.
  await writeFile(preload,`
    import cp from 'node:child_process';
    import fs from 'node:fs/promises';
    import {syncBuiltinESMExports} from 'node:module';
    import {appendFileSync,unlinkSync,writeFileSync} from 'node:fs';
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    const D=Date,stamp=${JSON.stringify(checkedAt)},log=${JSON.stringify(log)},approval=${JSON.stringify(approval)},
      packetFile=${JSON.stringify(file)},pin=${JSON.stringify(rootHash)},mutation=${JSON.stringify(mutation??null)};
    const mutatePath=()=>{const packet=JSON.parse(readFileSync(packetFile,'utf8'));packet.facts[0].move=.341;
      writeFileSync(packetFile,JSON.stringify(packet));};
    let fakeNow=D.parse(stamp);
    global.Date=class extends D {constructor(...a){super(...(a.length?a:[fakeNow]));}static now(){return fakeNow;}};
    global.fetch=()=>{appendFileSync(log,'unexpected-network\\n');throw Error('This fixture has no network');};
    const real=cp.execFileSync;
    cp.execFileSync=(bin,args,opts)=>{
      if(process.env.FIXTURE_FRESH==='true'&&bin===process.execPath&&args[0].endsWith('krx-check.mjs')){
        if(mutation==='before-read')mutatePath();
        if(mutation==='just-one-byte')appendFileSync(packetFile,' ');
        return JSON.stringify({mode:'full',file:packetFile,
          ...(mutation==='missing-pin'?{}:{packetSha256:mutation==='invalid-pin'?pin.toUpperCase():pin})});
      }
      return real(bin,args,opts);
    };
    cp.execFile=(exe,args,opts,done)=>{
      if(exe!==${JSON.stringify(fake)})throw Error('Unexpected subprocess');
      const auth=args.includes('auth');
      return {stdin:{on(){},end(body){
        appendFileSync(log,auth?'preflight\\n':'prompt\\n');
        if(auth){
          if(mutation==='after-read')mutatePath();
          if(${JSON.stringify(revocation??null)}==='removed')unlinkSync(approval);
          if(${JSON.stringify(revocation??null)}==='expired')writeFileSync(approval,JSON.stringify(${JSON.stringify({...fixtureGrant,validThrough:'2026-12-03'})}));
          queueMicrotask(()=>done(null,JSON.stringify({loggedIn:true,authMethod:'claude.ai'})));
        }else{
          const prompt=JSON.parse(body),names=prompt.rows;
          if(mutation==='late-memo')assert.equal(prompt.operatorMemo,'새 가상 메모');
          assert.equal(names[0].move,.021); // Only the verified in-memory bytes may supply the prompt.
          queueMicrotask(()=>done(null,JSON.stringify({type:'result',subtype:'success',is_error:false,
            result:JSON.stringify(names.map(({symbol})=>({symbol,thesis:'가상 관찰',risk:'가상 위험',invalidation:'가상 조건'}))) })));
        }
      }}};
    };
    let authorizationReads=0;
    const read=fs.readFile;
    fs.readFile=async(path,...args)=>{
      if(path===approval&&++authorizationReads===2&&mutation?.startsWith('late-')){
        if(mutation==='late-holdings'){
          const target=${JSON.stringify(join(folder,'positions.json'))};
          await fs.writeFile(target+'.test-tmp',JSON.stringify(${JSON.stringify(update)}));
          await fs.rename(target+'.test-tmp',target);
        }else if(mutation==='late-slot'){
          fakeNow=D.parse('2026-12-04T01:00:00.000Z');
        }else{
          // Same filesystem commit as a legitimate concurrent terminal operation.
          const args=mutation==='late-meter'?[${JSON.stringify(checkCLI)},'usage','10','99','10']:
            [${JSON.stringify(commandCLI)},${JSON.stringify(installFile)}];
          const written=JSON.parse(real(process.execPath,args,{encoding:'utf8',timeout:5000}));
          assert.equal(mutation==='late-meter'?written.weeklyPct:written.mode,
            mutation==='late-meter'?99:mutation==='late-command'?'observe-only':'normal');
        }
      }
      return read(path,...args);
    };
    syncBuiltinESMExports();
  `);
  const run=(fresh,...args)=>{
    const result=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:8000,env:{
      MARKET_DESK_DIR:root,MARKET_DESK_CLAUDE:fake,KRX_AUTO_ENABLED:'true',FIXTURE_FRESH:String(fresh),
      NODE_OPTIONS:'--import='+pathToFileURL(preload).href,
      ...(process.platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})}});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
  };
  const calls=async()=>readFile(log,'utf8').then(s=>s.trim().split('\n')).catch(e=>{
    if(e.code==='ENOENT')return [];throw e;
  });
  const claims=async()=>readdir(join(daily,'claims')).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  return {run,file,daily,calls,claims,rootHash,folder};
}
test('supplied files and recovered same-slot packets stay rules-only even with a current affirmative grant',async t=>{
  const provided=await prepare(t);
  for(const args of [[provided.file],['--rules-only',provided.file]]){
    const result=provided.run(false,...args);
    assert.equal(result.health.state,'rules');assert.equal(result.health.source,'provided');
    assert.deepEqual(await provided.calls(),[]);assert.deepEqual(await provided.claims(),[]);
  }
  const restarted=await prepare(t);
  const recovered=restarted.run(false);
  assert.equal(recovered.health.state,'rules');assert.equal(recovered.health.source,'scheduled');
  assert.match(recovered.reason,/보관된 회차.*로컬 규칙/);
  assert.deepEqual(await restarted.calls(),[]);assert.deepEqual(await restarted.claims(),[]);
});
test('fresh scheduled intake with absent, refused or expired external approval remains local before any probe',async t=>{
  for(const grant of [null,{...fixtureGrant,claudeUseApproved:false},{...fixtureGrant,validThrough:'2026-12-03'}]){
    const f=await prepare(t,{grant});
    const result=f.run(true);
    assert.equal(result.health.state,'rules');assert.match(result.reason,/외부 모델 처리 허가/);
    assert.deepEqual(await f.calls(),[]);assert.deepEqual(await f.claims(),[]);
  }
});
test('withdrawal or expiry during authentication blocks the scheduled prompt without consuming a claim',async t=>{
  for(const revocation of ['removed','expired']){
    const f=await prepare(t,{revocation});
    const result=f.run(true);
    assert.equal(result.health.state,'rules');assert.match(result.reason,/처리 허가 미확인 또는 변경/);
    assert.deepEqual(await f.calls(),['preflight']);assert.deepEqual(await f.claims(),[]);
    assert.ok((await readdir(f.daily)).every(name=>!name.endsWith('.watch.json')&&!name.endsWith('.dispatch.json')));
  }
});
test('approved fresh scheduled model stand-in produces one sealed watch; reopening that archive does not call again',async t=>{
  const f=await prepare(t);
  const first=f.run(true);
  assert.equal(first.health.state,'watched');assert.deepEqual(await f.calls(),['preflight','prompt']);
  assert.equal((await f.claims()).length,1);const saved=await readFile(first.file);
  const duplicate=f.run(false);
  assert.equal(duplicate.health.state,'duplicate');assert.deepEqual(await f.calls(),['preflight','prompt']);
  assert.deepEqual(await readFile(first.file),saved);assert.equal((await f.claims()).length,1);
});


test('scheduled restart with a substituted watch trace preserves the watch and runs only local rules',async t=>{
  const f=await prepare(t),first=f.run(true);
  assert.equal(first.health.state,'watched');
  const stored=JSON.parse(await readFile(first.file,'utf8'));
  const swapped={...stored,dispatchTrace:{...stored.dispatchTrace,dispatchId:stored.dispatchId.replace(/^./,c=>c==='a'?'b':'a')}};
  const saved=JSON.stringify(swapped);
  await writeFile(first.file,saved);
  const duplicate=f.run(false);
  assert.equal(duplicate.health.state,'rules');
  assert.equal(duplicate.recovered,'rules');
  assert.deepEqual(await f.calls(),['preflight','prompt']);
  assert.equal((await f.claims()).length,1);
  assert.equal(await readFile(first.file,'utf8'),saved);
});

test('missing, malformed or changed scanner bytes stay local without exposing the pin or claiming a model',async t=>{
  for(const mutation of ['before-read','just-one-byte','missing-pin','invalid-pin']){
    const f=await prepare(t,{mutation});
    const result=f.run(true);
    assert.equal(result.health.state,'rules');
    assert.match(result.reason,mutation.endsWith('-pin')?/바이트 확인값이 없어/:/바이트가 일치하지 않아/);
    assert.deepEqual(await f.calls(),[]);assert.deepEqual(await f.claims(),[]);
    assert.doesNotMatch(JSON.stringify(result),new RegExp('packetSha256|'+f.rootHash));
    assert.doesNotMatch(await readFile(join(f.folder,'auto-status.json'),'utf8'),new RegExp('packetSha256|'+f.rootHash));
  }
});
test('a post-open pathname edit cannot replace the exact bytes already admitted for the synthetic prompt',async t=>{
  const f=await prepare(t,{mutation:'after-read'}),admitted=f.run(true);
  assert.equal(admitted.health.state,'watched');assert.deepEqual(await f.calls(),['preflight','prompt']);
  assert.equal(JSON.parse(await readFile(f.file,'utf8')).facts[0].move,.341);
  assert.doesNotMatch(JSON.stringify(admitted),new RegExp('packetSha256|'+f.rootHash));
  assert.doesNotMatch(await readFile(admitted.file,'utf8'),new RegExp('packetSha256|'+f.rootHash));
});


test('scheduled dispatch revalidates local usage, operator mode, holdings and slot after the asynchronous supply authorization',async t=>{
  for(const [mutation,reason] of [['late-meter',/구독 여유/],['late-command',/규칙 관찰만/],
    ['late-holdings',/보유 목록이나 시세/],['late-slot',/현재 슬롯/]]){
    const f=await prepare(t,{mutation}),result=f.run(true);
    assert.equal(result.health.state,'rules');
    assert.match(result.reason,reason);
    assert.deepEqual(await f.calls(),['preflight']);
    assert.deepEqual(await f.claims(),[]);
    assert.ok((await readdir(f.daily)).every(name=>!name.endsWith('.watch.json')&&!name.endsWith('.dispatch.json')));
    await assert.rejects(readFile(join(f.folder,date+'-auto-stop.json')),{code:'ENOENT'});
  }
});

test('a memo installed during final supply authorization supplies only the current memo to the single scheduled prompt',async t=>{
  const f=await prepare(t,{mutation:'late-memo'}),result=f.run(true);
  assert.equal(result.health.state,'watched');
  assert.deepEqual(await f.calls(),['preflight','prompt']);
  assert.equal((await f.claims()).length,1);
  assert.doesNotMatch(JSON.stringify(result),/이전 가상 메모|새 가상 메모/);
  assert.doesNotMatch(await readFile(result.file,'utf8'),/이전 가상 메모|새 가상 메모/);
});
