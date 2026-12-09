import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,mkdir,readFile,readdir,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkOfficeSetup,createOfficeServer,officeHookSettings} from '../scripts/krx-office.mjs';
import {acquireOfficeBucket,normalizeOfficeHook,officeBucketLimit,officeEventFolder,officeEventLimit,officeFreshMs,officeHookEvents,
  officeInputLimit,officeRetentionMs,readOfficeState,recordOfficeHook} from '../lib/krx-office-events.js';

const now=new Date('2026-12-05T10:00:04.000Z');
const key=Buffer.alloc(32,1);
const payload=(event,extra={})=>({hook_event_name:event,session_id:'raw-session-should-not-be-seen-431',
  transcript_path:'/should/never/read/claude.jsonl',prompt:'synthetic prompt; must never persist',
  last_assistant_message:'do not retain assistant message',tool_input:{command:'do not retain Bash input'},
  agent_type:'krx-review-coordinator',...extra});
const path=fileURLToPath(new URL('../scripts/krx-office-hook.mjs',import.meta.url));

async function work(t) {
  const dir=await mkdtemp(join(tmpdir(),'market-office-fixture-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('uses only fixed session, role and lifecycle metadata and never emits hook input or transcripts',()=>{
  const base=payload('SubagentStart',{agent_type:'krx-debate-pro',agent_id:'real-raw-agent-id'});
  const events=normalizeOfficeHook(base,key,now);
  assert.deepEqual(events.map(({role,kind,target})=>[role,kind,target]),[
    ['krx-debate-pro','start',undefined],['session','handoff','krx-debate-pro'],
  ]);
  assert.match(events[0].run,/^[a-f0-9]{16}$/);
  assert.equal(events[0].run,events[1].run);
  assert.notEqual(events[0].run,normalizeOfficeHook(base,Buffer.alloc(32,2),now)[0].run);
  assert.deepEqual(Object.keys(events[0]).sort(),['actor','at','kind','role','run']);
  assert.match(events[0].actor,/^[a-f0-9]{16}$/);
  assert.equal(events[1].actor,undefined);
  const endForActor=normalizeOfficeHook({...base,hook_event_name:'SubagentStop'},key,now)[0];
  assert.equal(events[0].actor,endForActor.actor);
  for(const change of [{agent_id:'another-agent'},{session_id:'another-session'},{agent_type:'krx-debate-con'}]){
    assert.notEqual(normalizeOfficeHook({...base,...change},key,now)[0].actor,events[0].actor);
  }
  assert.notEqual(normalizeOfficeHook(base,Buffer.alloc(32,2),now)[0].actor,events[0].actor);
  assert.deepEqual(normalizeOfficeHook({...base,agent_id:'bad agent'},key,now),[]);
  assert.doesNotMatch(JSON.stringify(events),/raw-|431|claude.jsonl|prompt|Bash|retain/);
  assert.deepEqual(normalizeOfficeHook({...base,agent_type:'general-purpose'},key,now),[]);
  assert.deepEqual(normalizeOfficeHook({...base,agent_type:'kr:validate'},key,now),[]);
  assert.deepEqual(normalizeOfficeHook({...base,agent_type:undefined},key,now),[]);
  assert.deepEqual(normalizeOfficeHook({...base,hook_event_name:'ConfigChange'},key,now),[]);
  assert.deepEqual(normalizeOfficeHook({...base,session_id:'../../different-project'},key,now),[]);
  const explicit=normalizeOfficeHook(payload('PostToolUse',{agent_type:'krx-debate-pro',tool_name:'SubagentHandback'}),key,now)[0];
  assert.deepEqual([explicit.role,explicit.kind,explicit.target],['krx-debate-pro','handoff','session']);
  const end=normalizeOfficeHook(payload('SubagentStop',{agent_type:'krx-debate-pro'}),key,now);
  assert.equal(end.length,1);assert.equal(end[0].kind,'end');assert.equal(end[0].target,undefined);
  const stop=normalizeOfficeHook(payload('SessionEnd'),key,now)[0];
  assert.deepEqual([stop.role,stop.kind],['session','end']);
});

test('synthetic official CLI inputs survive separate concurrent processes while raw prompt fields do not',async t=>{
  const dir=await work(t),root=join(dir,'different-local-state'), folder=officeEventFolder(dir,root);
  const options={encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:root},timeout:2000};
  const launch=event=>spawnSync(process.execPath,[path],{...options,input:JSON.stringify(event)});
  const start=launch(payload('SessionStart')), tool=launch(payload('PreToolUse',{tool_name:'Bash'}));
  const denial=launch(payload('PermissionRequest'));
  const exit=launch(payload('SessionEnd'));
  for(const r of [start,tool,denial,exit]){
    assert.equal(r.status,0);assert.equal(r.stdout,'');assert.equal(r.stderr,'');
  }
  const large=launch(payload('SessionStart',{prompt:'s'.repeat(officeInputLimit+1)}));
  assert.equal(large.stdout,'');assert.equal(large.stderr,'');
  const events=(await readOfficeState(folder)).events;
  assert.deepEqual(events.map(e=>[e.role,e.kind]),[
    ['session','start'],['krx-review-coordinator','work'],['krx-review-coordinator','idle'],['session','end'],
  ]);
  assert.equal(new Set(events.map(e=>e.run)).size,1);
  const files=await readdir(folder), data=await readFile(join(folder,files.find(f=>f.endsWith('.ndjson'))),'utf8');
  assert.doesNotMatch(data,/raw-session|synthetic prompt|claude\.jsonl|Bash input|retain assistant/);
  const separate=Array.from({length:8},(_,i)=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path],{env:options.env,stdio:['pipe','ignore','ignore']});
    child.on('error',reject);child.on('exit',resolve);
    child.stdin.end(JSON.stringify(payload('SubagentStart',{agent_type:'krx-debate-con',session_id:'real-process-'+i})));
  }));
  assert.deepEqual(await Promise.all(separate),Array(8).fill(0));
  assert.equal((await readOfficeState(folder)).events.filter(e=>e.role==='krx-debate-con').length,8);
  await Promise.all(Array.from({length:12},(_,i)=>recordOfficeHook(folder,
    payload('SubagentStart',{agent_type:'krx-debate-pro',agent_id:'test-actor-'+i,session_id:'test-concurrent-'+i}),now))).then(v=>assert.ok(v.every(Boolean)));
  const concurrent=(await readOfficeState(folder,now)).events;
  assert.equal(concurrent.length,24);
  assert.equal(new Set(concurrent.map(e=>e.run)).size,12);
  assert.equal(new Set(concurrent.filter(e=>e.kind==='start').map(e=>e.actor)).size,12);
  assert.ok(concurrent.filter(e=>e.kind==='handoff').every(e=>e.actor===undefined));
  for(let i=0;i<24;i+=2){assert.equal(concurrent[i].kind,'start');assert.equal(concurrent[i].run,concurrent[i+1].run);}
});

test('Win32 bucket acquisition tolerates a pending-delete EPERM without bypassing the lock',async()=>{
  const atLock='minute.lock', sleep=async()=>{};
  const denied=Object.assign(Error('no access'),{code:'EPERM'});
  const exists=Object.assign(Error('lock owned'),{code:'EEXIST'});
  const unrelated=Object.assign(Error('disk full'),{code:'ENOSPC'});
  let calls=0;
  const create=async(path,options)=>{
    assert.equal(path,atLock);
    assert.deepEqual(options,{mode:0o700});
    if(++calls===1)throw exists;
    if(calls===2)throw denied;
    // Only this third successful mkdir grants ownership.
  };
  assert.equal(await acquireOfficeBucket(atLock,{platform:'win32',create,sleep}),true);
  assert.equal(calls,3);
  calls=0;
  await assert.rejects(acquireOfficeBucket(atLock,{platform:'win32',sleep,create:async()=>{calls++;throw denied;}}),error=>error===denied);
  assert.equal(calls,40);
  for(const [platform,error] of [['linux',denied],['win32',unrelated]]){
    calls=0;
    await assert.rejects(acquireOfficeBucket(atLock,{platform,sleep,create:async()=>{calls++;throw error;}}),value=>value===error);
    assert.equal(calls,1);
  }
  assert.equal(await acquireOfficeBucket(atLock,{platform:'win32',sleep,create:async()=>{throw exists;}}),false);
});

test('retention, truncation, freshness, and invalid stored lines are bounded and explicit',async t=>{
  const dir=await work(t);
  assert.deepEqual(await readOfficeState(dir,now),{
    version:1,mode:'live',source:'claude-code-hooks',serverAt:now.toISOString(),lastEventAt:null,stale:true,events:[],
  });
  const old=new Date(+now-officeRetentionMs-60_000);
  await recordOfficeHook(dir,payload('SessionStart'),old);
  const oldFile=(await readdir(dir)).find(f=>f.endsWith('.ndjson'));
  await recordOfficeHook(dir,payload('SessionStart'),now);
  assert.ok(!(await readdir(dir)).includes(oldFile));
  const minute=Math.floor(+now/60_000),file=join(dir,minute+'.ndjson');
  const initial=await readFile(file,'utf8');
  const event=JSON.parse(initial.trim());
  const good=JSON.stringify({...event,extra:'must strip this injected field'})+'\n';
  await writeFile(file,good+'not-json\n{"unfinished":');
  let state=await readOfficeState(dir,new Date(+now+officeFreshMs+1));
  assert.equal(state.stale,true);assert.deepEqual(state.events,[event]);
  await writeFile(file,initial.repeat(officeEventLimit+10));
  state=await readOfficeState(dir,now);
  assert.equal(state.events.length,officeEventLimit);assert.equal(state.lastEventAt,now.toISOString());assert.equal(state.stale,false);
  const accepted=await recordOfficeHook(dir,payload('SessionStart'),now);
  assert.equal(accepted,true);
  let blocked=false;
  for(let i=0;i<250;i++){
    if(!await recordOfficeHook(dir,payload('PreToolUse'),now)){blocked=true;break;}
  }
  assert.equal(blocked,true);assert.ok((await stat(file)).size<=officeBucketLimit);
  assert.equal((await readOfficeState(dir,new Date(+now+officeRetentionMs+1))).events.length,0);
});

function web(port,path,headers={},method='GET'){
  return new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path,headers,method},res=>{
      const buffers=[];res.on('data',b=>buffers.push(b));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(buffers).toString()}));
    });
    req.on('error',reject);req.end();
  });
}

test('the loopback Office HTTP bridge serves only local allowlisted assets and no broker or secret paths',async t=>{
  const dir=await work(t),folder=join(dir,'events'),pub=join(dir,'public');
  await mkdir(pub);await writeFile(join(pub,'command-center.html'),'<h1>Command center fixture</h1>');
  await writeFile(join(pub,'office-plan.js'),'export const fixture=1;');
  await writeFile(join(pub,'.env'),'not an asset');await writeFile(join(pub,'passwd'),'not an asset');
  await recordOfficeHook(folder,payload('SessionStart'),now);
  const server=createOfficeServer({folder,publicDir:pub,clock:()=>now});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const {port,address}=server.address();assert.equal(address,'127.0.0.1');
  const normal=await web(port,'/?view=office',{'Sec-Fetch-Site':'none'});
  assert.equal(normal.status,200);assert.match(normal.text,/Command center fixture/);
  const plan=await web(port,'/office-plan.js',{'Sec-Fetch-Site':'same-origin'});
  assert.equal(plan.status,200);assert.match(plan.headers['content-type'],/javascript/);
  assert.equal(plan.text,'export const fixture=1;');
  assert.equal((await web(port,'/office-plan.js',{'Sec-Fetch-Site':'cross-site'})).status,403);
  const same=await web(port,'/office-state',{Origin:`http://127.0.0.1:${port}`,'Sec-Fetch-Site':'same-origin'});
  assert.equal(same.status,200);assert.equal(JSON.parse(same.text).events.length,1);
  assert.equal(same.headers['cache-control'],'no-store');
  assert.equal(same.headers['cross-origin-resource-policy'],'same-origin');
  assert.match(same.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.equal(same.headers['access-control-allow-origin'],undefined);
  for(const invalid of [
    {Host:'random-domain.example:'+port},{Host:'localhost:'+port},{Origin:'https://another.example'},
    {Origin:'null'},{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'},{'X-Forwarded-Host':'external.example'},
  ])assert.equal((await web(port,'/office-state',invalid)).status,403);
  assert.equal((await web(port,'/office-state',{},'POST')).status,405);
  assert.equal((await web(port,'/office-state',{},'HEAD')).text,'');
  for(const outside of ['/api/member-account','/office-events/alias.key','/.env','/passwd','/../office.html','/%2e%2e/office.html'])
    assert.equal((await web(port,outside)).status,404);
  if(process.platform!=='win32'){
    await symlink(join(pub,'.env'),join(pub,'office.js'));
    assert.equal((await web(port,'/office.js')).status,404);
  }
});

test('hook opt-in settings use official shell-free command handlers and never invoke a model',()=>{
  const settings=officeHookSettings();
  assert.deepEqual(Object.keys(settings.hooks),officeHookEvents);
  for(const config of Object.values(settings.hooks)){
    assert.deepEqual(config,[{hooks:[{type:'command',command:'node',args:['${CLAUDE_PROJECT_DIR}/scripts/krx-office-hook.mjs'],timeout:2}]}]);
  }
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/krx-office.mjs',import.meta.url)),'--settings'],{encoding:'utf8'});
  assert.equal(r.status,0);assert.deepEqual(JSON.parse(r.stdout),settings);assert.equal(r.stderr,'');
});

test('local office setup check reads only expected hooks and reports activity without exposing settings',async t=>{
  const d=await work(t), config=join(d,'.claude','settings.local.json');
  const options={projectDir:d,clock:()=>now};
  assert.equal((await checkOfficeSetup(options)).setup,'missing');
  await mkdir(join(d,'.claude'));
  await writeFile(config,'not JSON');
  assert.equal((await checkOfficeSetup(options)).setup,'unreadable');
  const wanted=officeHookSettings();
  await writeFile(config,JSON.stringify({...wanted,disableAllHooks:true}));
  assert.equal((await checkOfficeSetup(options)).setup,'disabled');
  await writeFile(config,JSON.stringify({hooks:{SessionStart:wanted.hooks.SessionStart},SECRET:'never-output-this'}));
  const partial=await checkOfficeSetup(options);
  assert.equal(partial.setup,'partial');assert.equal(partial.matched,1);
  assert.equal(partial.activity,'none');
  assert.doesNotMatch(JSON.stringify(partial),/never-output-this/);
  await writeFile(config,JSON.stringify(wanted));
  await recordOfficeHook(officeEventFolder(d),payload('SessionStart'),now);
  const current=await checkOfficeSetup(options);
  assert.equal(current.setup,'configured');assert.equal(current.matched,current.expected);
  assert.equal(current.activity,'recent');assert.equal(current.lastEventAt,now.toISOString());
  assert.equal((await checkOfficeSetup({...options,clock:()=>new Date(+now+officeFreshMs+1)})).activity,'older');
});
