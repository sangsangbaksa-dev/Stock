import {spawn} from 'node:child_process';
import {win32 as path} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readKrxWindowsSnapshot} from './krx-windows-pipe.js';

const failed=()=>Error('non-local-path');
const absolute=value=>typeof value==='string'&&/^[a-z]:\\/i.test(value)&&
  !/[\u0000-\u001f"<>|?*%]/.test(value)&&!value.slice(2).includes(':')&&
  !value.slice(3).split('\\').some(part=>part==='.'||part==='..');
const keyForm=/^[a-z][a-z0-9-]{0,40}$/;
const file=(key,value,allowMissing=false)=>({key,path:value,role:'file',allowMissing});
const folder=(key,value,allowMissing=false,child)=>({key,path:value,role:'directory',allowMissing,...(child?{child}:{})});
const allowed=(state,item)=>state==='ready'||item.allowMissing&&(item.role==='file'?state==='missing':
  state==='missing'||state==='missing-allowed');
const exactTransactionFields=value=>value&&typeof value==='object'&&Object.keys(value).sort().join(',')==='key,path,state';

function systemLauncher(env){
  const root=env.SystemRoot;
  if(!absolute(root)||env.WINDIR&&path.normalize(env.WINDIR).toLowerCase()!==path.normalize(root).toLowerCase())throw failed();
  // Windows PowerShell 5.1 can compile the fixed helper in the user's local
  // OS temp directory. Do not accept a data directory or remote TEMP override.
  const profile=env.LOCALAPPDATA;
  if(!absolute(profile)||!/[\\]AppData[\\]Local$/i.test(profile)||
    path.parse(profile).root.toLowerCase()!==path.parse(root).root.toLowerCase())throw failed();
  return {path:path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'),root,temp:path.join(profile,'Temp')};
}
const probePhases=new Set(['helper-entered','os-check-start','os-confirmed','system-modules-fix-start','system-modules-fixed',
  'static-path-start','static-path-ready','static-import-start','static-import-done','temp-check-start','temp-confirmed','stdin-wait','stdin-eof','stdin-received',
  'request-validated','compiler-start','compiler-ready','drive-query-start','drive-query-complete','path-check-start',
  'response-encoded','response-written']);
const probeFlags=new Set(['spawned','requestFlushed','stdoutSeen','stdoutEnded','responseValidated','childExited','childClosed']);

export function makeKrxWindowsPaperProbeTrace(){
  const flags=Object.fromEntries([...probeFlags].map(key=>[key,false]));
  let phase=null,refused=false,carry='',observed=0,capped=false;
  return {
    mark(key){if(probeFlags.has(key))flags[key]=true;},
    add(chunk){
      const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
      const count=Math.max(0,Math.min(bytes.length,2048-observed));
      if(count<bytes.length)capped=true;
      if(!count)return;
      observed+=count;
      const lines=(carry+bytes.subarray(0,count).toString('ascii')).split(/\r?\n/);
      carry=lines.pop();
      for(const line of lines){
        const marker=/^KRX-PROBE:([a-z-]+)$/.exec(line)?.[1];
        if(probePhases.has(marker))phase=marker;
        if(marker==='helper-refused')refused=true;
      }
    },
    snapshot(){return {phase,refused,capped,...flags};},
  };
}
const failureKinds=new Set(['bootstrap','launch','request-pipe','child-exit','response-frame','timeout']);
class LocalProbeFailure extends Error {
  constructor(reason,trace){
    super('non-local-path');
    if(trace)this.probe={failure:failureKinds.has(reason)?reason:'bootstrap',...trace.snapshot()};
  }
}
async function nativeExchange(request){
  const diagnostic=process.env.KRX_WINDOWS_PROBE_DIAGNOSTICS==='1';
  const trace=diagnostic?makeKrxWindowsPaperProbeTrace():null;
  const failure=reason=>new LocalProbeFailure(reason,trace);
  let child,timer;
  try {
    if(process.platform!=='win32')throw failure('bootstrap');
    const helper=fileURLToPath(new URL('../scripts/krx-paper-week-windows-preflight.ps1',import.meta.url));
    if(!absolute(helper))throw failure('bootstrap');
    const system=systemLauncher(process.env),bytes=Buffer.from(JSON.stringify(request),'utf8');
    if(bytes.length>16384)throw failure('bootstrap');
    child=spawn(system.path,['-NoLogo','-NoProfile','-NonInteractive','-File',helper],{
      cwd:system.root,
      env:{OS:'Windows_NT',SystemRoot:system.root,WINDIR:system.root,TEMP:system.temp,TMP:system.temp,
        ...(diagnostic?{KRX_WINDOWS_PROBE_DIAGNOSTICS:'1'}:{})},
      windowsHide:true,stdio:['pipe','pipe',diagnostic?'pipe':'ignore'],
    });
    if(diagnostic)child.stderr.on('data',chunk=>trace.add(chunk));
    const completion=new Promise((resolve,reject)=>{
      child.once('spawn',()=>trace?.mark('spawned'));
      child.once('error',()=>reject(failure('launch')));
      child.once('exit',()=>trace?.mark('childExited'));
      child.once('close',code=>{
        trace?.mark('childClosed');
        if(code===0)resolve();else reject(failure('child-exit'));
      });
      child.stdin.once('error',()=>reject(failure('request-pipe')));
    });
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('timeout')),10000);});
    const stream=async function*(){
      for await(const chunk of child.stdout){trace?.mark('stdoutSeen');yield chunk;}
      trace?.mark('stdoutEnded');
    };
    const response=readKrxWindowsSnapshot(stream()).then(value=>{
      trace?.mark('responseValidated');return value;
    },()=>{throw failure('response-frame');});
    const result=Promise.all([completion,response]);
    child.stdin.end('KRX1:'+bytes.toString('base64')+'\r\n',error=>{
      if(!error)trace?.mark('requestFlushed');
    });
    return (await Promise.race([result,timeout]))[1];
  }catch(error){
    if(error instanceof LocalProbeFailure)throw error;
    throw failure('bootstrap');
  }finally{
    clearTimeout(timer);
    if(child&&child.exitCode===null&&child.signalCode===null){try{child.kill();}catch{}}
  }
}

// Default exchange is the current local OS; injection is for deterministic
// tests. The response and evaluated paths remain private to this process.
export async function checkKrxWindowsPaperPaths(paths,{basePath=process.cwd(),exchange=nativeExchange}={}){
  if(!Array.isArray(paths)||!paths.length||paths.length>24||new Set(paths.map(x=>x?.key)).size!==paths.length||
    typeof basePath!=='string'||!absolute(basePath)||paths.some(x=>!x||!keyForm.test(x.key)||
      typeof x.path!=='string'||!x.path||x.path.length>2048||
      !['file','directory'].includes(x.role)||typeof x.allowMissing!=='boolean'||
      (x.child!==undefined&&(x.child!=='kr'||x.role!=='directory'))))throw failed();
  let response;
  try{response=await exchange({version:1,kind:'krx-paper-path-check',base:basePath,paths});}
  catch(error){if(error instanceof LocalProbeFailure)throw error;throw failed();}
  if(response?.version!==1||response.kind!=='krx-paper-path-result'||!Array.isArray(response.paths)||
    response.paths.length!==paths.length)throw failed();
  const checked=Object.create(null);
  let missingManifest=false;
  for(let i=0;i<paths.length;i++){
    const result=response.paths[i],item=paths[i];
    if(!exactTransactionFields(result)||result.key!==item.key||!absolute(result.path))throw failed();
    if(item.key==='manifest'&&item.role==='file'&&!item.allowMissing&&result.state==='missing')missingManifest=true;
    else if(!allowed(result.state,item))throw failed();
    const requested=path.resolve(basePath,item.path);
    const expected=item.child?path.join(requested,item.child):requested;
    if(path.normalize(result.path).toLowerCase()!==expected.toLowerCase())throw failed();
    checked[item.key]=result.path;
  }
  // Distinguish a missing plan only after all local paths have passed validation.
  if(missingManifest)throw Object.assign(Error('missing-manifest'),{code:'ENOENT',path:path.resolve(basePath,paths.find(x=>x.key==='manifest').path)});
  return checked;
}

// Reusable preflight for an ordinary local data root. No plan, account,
// weekly state, evidence file or runtime setting is read to check this root.
export async function checkKrxWindowsPaperLocalRoot(value,{basePath=process.cwd(),allowMissing=false,
  child,exchange}={}){
  return (await checkKrxWindowsPaperPaths([folder('root',value,allowMissing,child)],{basePath,exchange})).root;
}
export async function prepareKrxWindowsPaperInvocation(manifest,configuredDataDir,options={}){
  const basePath=options.basePath??process.cwd();
  return checkKrxWindowsPaperPaths([folder('checkout',basePath),file('manifest',manifest),
    folder('root',configuredDataDir||'.market-desk',true,'kr')],options);
}

export async function guardKrxWindowsPaperOutputs(root,plan,options={}){
  const lock=path.join(root,'paper-weeks'),run=path.join(lock,plan.weekId);
  // Check the raw slug as a directory component too; the portable manifest
  // parser intentionally has no platform-specific device-name checks.
  if(!/^[a-z0-9][a-z0-9-]{0,47}$/.test(plan.weekId))throw failed();
  const runFiles=['plan-digest.json','final.json','last-status.json','paper-week-metrics.json','paper-week-metrics-commit.json'];
  const lockFiles=['.scheduler-lock.sqlite','.scheduler-lock.sqlite-journal','.scheduler-lock.sqlite-wal','.scheduler-lock.sqlite-shm'];
  await checkKrxWindowsPaperPaths([folder('root',root,true),folder('lock',lock,true),folder('run',run,true),
    file('published',path.join(root,'paper-week-status.json'),true),
    ...lockFiles.map((name,i)=>file('lock-file-'+i,path.join(lock,name),true)),
    ...runFiles.map((name,i)=>file('run-file-'+i,path.join(run,name),true))],options);
}

export function makeKrxWindowsPaperEvidenceReader(root,plan,read,{now=Date.now,...options}={}){
  const evidence=path.join(root,plan.evidenceDirectory);
  const planned=Object.hasOwn(plan,'days')?new Set(plan.days):new Set(Object.keys(plan.calendar??{}));
  return async function checkedRead(value,max,sha,beforeRead){
    const checkDeadline=()=>{
      const expired=now()>=plan.expires;
      // The evaluator's deadline signal must not become an unreadable-path
      // result when a Windows startup or metadata check crosses the cutoff.
      beforeRead?.();
      if(expired)throw failed();
    };
    checkDeadline();
    const name=path.basename(value),day=name.slice(0,-5);
    if(name!==day+'.json'||!planned.has(day)||
      path.normalize(path.dirname(value)).toLowerCase()!==path.normalize(evidence).toLowerCase())throw failed();
    try {
      await checkKrxWindowsPaperPaths([folder('input-folder',evidence,true),file('input',value,true),
        folder('dated-archive',path.join(root,day),true)],options);
    }catch(error){
      beforeRead?.();
      throw error;
    }
    checkDeadline();
    try {return await read(value,max,sha,beforeRead);}
    finally {beforeRead?.();}
  };
}
