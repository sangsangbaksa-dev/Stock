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
async function nativeExchange(request){
  if(process.platform!=='win32')throw failed();
  const helper=fileURLToPath(new URL('../scripts/krx-paper-week-windows-preflight.ps1',import.meta.url));
  if(!absolute(helper))throw failed();
  const system=systemLauncher(process.env),bytes=Buffer.from(JSON.stringify(request),'utf8');
  if(bytes.length>16384)throw failed();
  let child,timer;
  try {
    child=spawn(system.path,['-NoLogo','-NoProfile','-NonInteractive','-File',helper],
      {cwd:system.root,env:{OS:'Windows_NT',SystemRoot:system.root,WINDIR:system.root,TEMP:system.temp,TMP:system.temp},
        windowsHide:true,stdio:['pipe','pipe','ignore']});
    const completion=new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('close',code=>code===0?resolve():reject(failed()));
      child.stdin.once('error',reject);
    });
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(failed()),10000);});
    const result=Promise.all([completion,readKrxWindowsSnapshot(child.stdout)]);
    child.stdin.end('KRX1:'+bytes.toString('base64')+'\r\n');
    return (await Promise.race([result,timeout]))[1];
  }catch{throw failed();}
  finally{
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
  try{response=await exchange({version:1,kind:'krx-paper-path-check',base:basePath,paths});}catch{throw failed();}
  if(response?.version!==1||response.kind!=='krx-paper-path-result'||!Array.isArray(response.paths)||
    response.paths.length!==paths.length)throw failed();
  const checked=Object.create(null);
  for(let i=0;i<paths.length;i++){
    const result=response.paths[i],item=paths[i];
    if(!exactTransactionFields(result)||result.key!==item.key||!allowed(result.state,item)||!absolute(result.path))throw failed();
    const requested=path.resolve(basePath,item.path);
    const expected=item.child?path.join(requested,item.child):requested;
    if(path.normalize(result.path).toLowerCase()!==expected.toLowerCase())throw failed();
    checked[item.key]=result.path;
  }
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
  return async function checkedRead(value,max,sha){
    if(now()>=plan.expires)throw failed();
    const name=path.basename(value),day=name.slice(0,-5);
    if(name!==day+'.json'||!planned.has(day)||
      path.normalize(path.dirname(value)).toLowerCase()!==path.normalize(evidence).toLowerCase())throw failed();
    await checkKrxWindowsPaperPaths([folder('input-folder',evidence,true),file('input',value,true),
      folder('dated-archive',path.join(root,day),true)],options);
    if(now()>=plan.expires)throw failed();
    return read(value,max,sha);
  };
}
