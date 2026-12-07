import {lstat,readFile} from 'node:fs/promises';
import {win32 as path} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {readKrxWindowsSnapshot} from '../lib/krx-windows-pipe.js';
import {inspectKrxWindowsTask} from '../lib/krx-windows-doctor.js';
import {readKrxAutomaticCompletionMarker} from '../lib/krx-budget-store.js';
import {hasKrxFeedAccess} from '../lib/krx-feed-access.js';
import {krxSchedulerFreshness,readKrxSchedulerReceipt} from '../lib/krx-scheduled-tick.js';

const safeFile=async(file,limit)=>{
  const {size,isFile}=await lstat(file).then(s=>({size:s.size,isFile:s.isFile()}));
  if(!isFile||size>limit)throw Error('unsafe-file');
  return readFile(file,'utf8');
};
const boolEnv=(vars,name)=>{
  const key=Object.keys(vars).find(k=>k.toUpperCase()===name);
  return key===undefined?undefined:vars[key];
};
const localForm=value=>typeof value==='string'&&/^[a-z]:[\\/]/i.test(value);
let phase='runtime';
try{
  const [sid,...extra]=process.argv.slice(2);
  if(process.platform!=='win32'||!process.version.startsWith('v24.')||typeof sid!=='string'||extra.length)throw Error('unsupported-runtime');
  const now=new Date(),workingDirectory=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  phase='snapshot-transport';
  let snapshot;
  try{snapshot=await readKrxWindowsSnapshot(process.stdin);}
  catch(error){phase=error.stage??phase;throw error;}
  phase='task';
  const task=inspectKrxWindowsTask(snapshot,{nodePath:process.execPath,workingDirectory,userSid:sid});
  phase='local';
  let dotenv='present',config={};
  try{ config=parseEnv(await safeFile(path.join(workingDirectory,'.env'),32768)); }
  catch(error){dotenv=error.code==='ENOENT'?'missing':'unreadable';}
  const effective=key=>boolEnv(process.env,key)??boolEnv(config,key);
  const dataSetting=effective('MARKET_DESK_DIR')||'.market-desk';
  const root=path.resolve(workingDirectory,dataSetting,'kr');
  let automaticCompletionMarker='unreadable',receipt={state:'not-read'},feed={sourceRecorded:null,externalModelApproved:null};
  // Do not contact UNC/share paths during an offline diagnosis.
  const isDrivePath=localForm(workingDirectory)&&localForm(root)&&!/^\\\\/.test(dataSetting);
  if(isDrivePath&&dotenv!=='unreadable'){
    automaticCompletionMarker=await readKrxAutomaticCompletionMarker(root,now);
    try{
      const receiptPath=path.join(root,'scheduler-status.json');
      const fs=await lstat(receiptPath).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(fs&&(!fs.isFile()||fs.size>16384))throw Error('unsafe-receipt');
      const stored=await readKrxSchedulerReceipt(root);
      receipt=stored?{state:'present',outcome:stored.state,freshness:krxSchedulerFreshness(stored,now)}:
        {state:'missing',freshness:krxSchedulerFreshness(null,now)};
    }catch{receipt={state:'unreadable'};}
    const [sourceRecorded,externalModelApproved]=await Promise.all([hasKrxFeedAccess(root,now),
      hasKrxFeedAccess(root,now,{forModel:true})]);
    feed={sourceRecorded,externalModelApproved};
  }
  console.log(JSON.stringify({version:1,kind:'krx-windows-doctor',task,local:{
    dotenv,drivePath:isDrivePath,configuredAutomaticModel:dotenv==='unreadable'?null:effective('KRX_AUTO_ENABLED')==='true',automaticCompletionMarker,receipt,feed
  }}));
}catch{
  console.error('Market Desk Windows preflight failed: '+phase+'.');
  process.exitCode=1;
}
