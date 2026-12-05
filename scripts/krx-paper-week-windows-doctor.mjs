import {createHash} from 'node:crypto';
import {lstat,open} from 'node:fs/promises';
import {win32 as path} from 'node:path';
import {fileURLToPath} from 'node:url';
import {krxPaperWeekPlanDigest,validateKrxPaperWeekPlan} from '../lib/krx-paper-week.js';
import {readKrxWindowsSnapshot} from '../lib/krx-windows-pipe.js';
import {isKrxPaperWeekManifestPath} from '../lib/krx-paper-week-windows.js';
import {inspectKrxPaperWeekWindowsReceipt,inspectKrxPaperWeekWindowsTask} from '../lib/krx-paper-week-windows-doctor.js';

const localDrive=value=>typeof value==='string'&&/^[a-z]:\\/i.test(value)&&
  !/[\u0000-\u001f"<>|?*]/.test(value)&&!value.slice(2).includes(':');
const unsafe=()=>Error('unsafe-local-input');

// Backend filenames come only from the validated manifest and fixed local
// storage layout, never from the action arguments of a queried task.
async function readLocal(file,limit=16384,includeDigest=false){
  let opened;
  try {
    if(!localDrive(file))throw unsafe();
    const absolute=path.resolve(file),drive=path.parse(absolute).root;
    const segments=absolute.slice(drive.length).split('\\');
    let directory=drive;
    for(const entry of segments.slice(0,-1)){
      directory=path.join(directory,entry);
      // Do not follow a declared symlink/junction into a different location.
      if(!(await lstat(directory)).isDirectory())throw unsafe();
    }
    const initial=await lstat(absolute);
    if(!initial.isFile()||initial.size<1||initial.size>limit)throw unsafe();
    opened=await open(absolute,'r');
    const current=await opened.stat();
    if(!current.isFile()||current.size<1||current.size>limit||initial.dev!==current.dev||initial.ino!==current.ino)throw unsafe();
    const buffer=Buffer.alloc(limit+1);
    let count=0;
    while(count<buffer.length){
      const {bytesRead}=await opened.read(buffer,count,buffer.length-count,count);
      if(bytesRead===0)break;
      count+=bytesRead;
    }
    if(count!==current.size||count>limit)throw unsafe();
    const bytes=buffer.subarray(0,count);
    const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    return {state:'ok',value,...(includeDigest?{digest:createHash('sha256').update(bytes).digest('hex')}:{})};
  }catch(error){
    return {state:error?.code==='ENOENT'?'missing':'unreadable'};
  }finally{await opened?.close();}
}

let phase='runtime';
try{
  const [userSid,...extra]=process.argv.slice(2);
  if(process.platform!=='win32'||!process.version.startsWith('v24.')||!userSid||extra.length)throw unsafe();
  phase='snapshot-transport';
  let request;
  try{request=await readKrxWindowsSnapshot(process.stdin);}
  catch(error){phase=error.stage??phase;throw error;}
  const {manifestPath,snapshot,localDrives}=request;
  const drives=new Set((Array.isArray(localDrives)?localDrives:[]).filter(x=>typeof x==='string'&&/^[a-z]:\\$/i.test(x))
    .map(x=>x.toUpperCase()));
  const onLocalDisk=file=>localDrive(file)&&drives.has(path.parse(file).root.toUpperCase());
  phase='local';
  const checkout=path.dirname(path.dirname(fileURLToPath(import.meta.url))),now=new Date();
  const file=isKrxPaperWeekManifestPath(manifestPath)&&onLocalDisk(manifestPath)?await readLocal(manifestPath,16384,true):{state:'unreadable'};
  let plan=null;
  if(file.state==='ok'){
    try{plan=validateKrxPaperWeekPlan(file.value);}catch{file.state='invalid';}
  }
  // Match the paper evaluator's inherited process environment; no .env read,
  // no provider configuration and no worker/account activity.
  let files={};
  const dataRoot=process.env.MARKET_DESK_DIR||'.market-desk';
  const root=path.resolve(checkout,dataRoot,'kr');
  const localRoot=!/^[\\/]/.test(dataRoot)&&(!/^[a-z]:/i.test(dataRoot)||localDrive(dataRoot))&&onLocalDisk(root);
  const normalizedDigest=plan&&krxPaperWeekPlanDigest(plan);
  if(plan&&localRoot){
    const runDir=path.join(root,'paper-weeks',plan.weekId);
    const binding=await readLocal(path.join(runDir,'plan-digest.json'),1024);
    files={binding};
    if(binding.state==='ok'&&binding.value?.digest===normalizedDigest){
      const final=await readLocal(path.join(runDir,'final.json'));
      files={...files,final,progress:final.state==='missing'?await readLocal(path.join(runDir,'last-status.json')):undefined,
        published:await readLocal(path.join(root,'paper-week-status.json'))};
    }
  }
  const receipt=inspectKrxPaperWeekWindowsReceipt(files,{plan:localRoot?plan:null,now,normalizedDigest});
  phase='task';
  const task=inspectKrxPaperWeekWindowsTask(snapshot,{manifestPath,plan,rawSha:file.digest,now,userSid,
    nodePath:process.execPath,root:checkout});
  console.log(JSON.stringify({version:1,kind:'krx-paper-week-windows-doctor',mode:'paper-only',task,receipt,
    manifest:{state:file.state==='ok'?'ready':file.state},deadline:plan?{state:+now>=plan.expires?'elapsed':'pending',at:plan.expiresAt}:null,
    storage:localRoot?'local-drive-path':'unavailable',scope:'local-evidence-only'}));
}catch{
  console.error('Market Desk Windows preflight failed: '+phase+'.');
  process.exitCode=1;
}
