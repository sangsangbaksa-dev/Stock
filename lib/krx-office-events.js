import {createHmac,randomBytes} from 'node:crypto';
import {appendFile,lstat,mkdir,readFile,readdir,rmdir,unlink,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {krxReviewRoles} from '../public/krx-review-roles.js';

const modelRoles=new Set(Object.values(krxReviewRoles).filter(role=>role.model!=='local').map(role=>role.name));
const scheduledRoles=new Set(['scheduled-normal','scheduled-urgent']);
const roles=new Set(['session',...modelRoles,...scheduledRoles]);
const kinds=new Set(['start','work','idle','handoff','end','error']);
export const officeHookEvents=Object.freeze(['SessionStart','SessionEnd','UserPromptSubmit',
  'PreToolUse','PostToolUse','PostToolUseFailure','PermissionRequest','SubagentStart','SubagentStop','Stop','StopFailure']);
export const officeFreshMs=90_000;
export const officeRetentionMs=30*60_000;
export const officeInputLimit=256*1024;
export const officeBucketLimit=24*1024;
export const officeEventLimit=120;
const minuteMs=60_000;
const runPattern=/^[a-f0-9]{16}$/;
const rawIdPattern=/^[\w.:~-]{1,192}$/;
const bucketPattern=/^\d{6,11}\.ndjson$/;
const bucketLockPattern=/^\d{6,11}\.lock$/;
const missing=error=>error?.code==='ENOENT';
const already=error=>error?.code==='EEXIST';
const minute=date=>Math.floor(+date/minuteMs);

export function officeEventFolder(projectDir, marketDeskDir){
  return join(marketDeskDir?resolve(projectDir,marketDeskDir):join(projectDir,'.market-desk'),'kr','office-events');
}

function approvedActor(payload) {
  if(payload.agent_type==null||payload.agent_type==='')return payload.agent_id?null:'session';
  if(payload.agent_id!=null&&(typeof payload.agent_id!=='string'||!rawIdPattern.test(payload.agent_id)))return null;
  return modelRoles.has(payload.agent_type)?payload.agent_type:null;
}

export function normalizeOfficeHook(payload,key,now=new Date()) {
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||!Buffer.isBuffer(key)||key.length!==32||
    typeof payload.session_id!=='string'||!rawIdPattern.test(payload.session_id)||!Number.isFinite(+now))return [];
  const role=approvedActor(payload);
  if(!role)return [];
  const run=createHmac('sha256',key).update('stock-office:v1\0').update(payload.session_id).digest('hex').slice(0,16);
  // The alias is scoped to this install, session, and role. Never retain raw agent IDs.
  const actor=role!=='session'&&payload.agent_id?createHmac('sha256',key)
    .update('stock-office:actor:v1\0').update(payload.session_id+'\0'+role+'\0'+payload.agent_id)
    .digest('hex').slice(0,16):undefined;
  const at=now.toISOString();
  const make=(kind,from=role,target)=>({at,role:from,kind,run,...(actor&&from===role?{actor}:{}),...(target?{target}:{})});
  switch(payload.hook_event_name){
    case 'SessionStart':return [make('start','session')];
    case 'SessionEnd':return [make('end','session')];
    case 'UserPromptSubmit':
    case 'PreToolUse':return [make('work')];
    case 'PostToolUse':
      return payload.tool_name==='SubagentHandback'&&role!=='session'?[make('handoff',role,'session')]:[make('work')];
    case 'SubagentStart':
      return role==='session'?[]:[make('start'),make('handoff','session',role)];
    case 'SubagentStop':return role==='session'?[]:[make('end')];
    case 'PermissionRequest':
    case 'Stop':return [make('idle')];
    case 'PostToolUseFailure':
    case 'StopFailure':return [make('error')];
    default:return [];
  }
}

// Never store any part of a hook object directly. The only durable identities are
// installation-scoped aliases; they cannot be matched to transcript IDs on another install.
async function officeKey(folder) {
  const file=join(folder,'alias.key');
  for(let i=0;i<8;i++){
    try{
      const info=await lstat(file);
      if(!info.isFile()||info.size>32)throw Error('invalid-office-key');
      const key=await readFile(file);
      if(key.length===32)return key;
    }catch(error){
      if(!missing(error))throw error;
      const key=randomBytes(32);
      try{await writeFile(file,key,{flag:'wx',mode:0o600});return key;}
      catch(error){if(!already(error))throw error;}
    }
    await wait(10);
  }
  throw Error('unavailable-office-key');
}

export function validOfficeEvent(value) {
  if(!value||typeof value!=='object'||!roles.has(value.role)||!kinds.has(value.kind)||
    typeof value.run!=='string'||!runPattern.test(value.run)||typeof value.at!=='string'||
    !Number.isFinite(Date.parse(value.at))||new Date(value.at).toISOString()!==value.at)return null;
  if(scheduledRoles.has(value.role)&&!['start','end','error'].includes(value.kind))return null;
  if(value.actor!==undefined&&(!modelRoles.has(value.role)||typeof value.actor!=='string'||!runPattern.test(value.actor)))return null;
  const actor=value.actor===undefined?{}:{actor:value.actor};
  if(value.kind==='handoff'){
    if(scheduledRoles.has(value.target)||!roles.has(value.target)||value.role===value.target)return null;
    return {at:value.at,role:value.role,kind:value.kind,run:value.run,...actor,target:value.target};
  }
  if(value.target!==undefined)return null;
  return {at:value.at,role:value.role,kind:value.kind,run:value.run,...actor};
}

async function listOffice(folder) {
  return readdir(folder,{withFileTypes:true}).catch(error=>{if(missing(error))return [];throw error;});
}

async function expireOfficeBuckets(folder,now,current) {
  // Paths are only generated by this collector. Never recursively delete contents.
  const cutoff=minute(new Date(+now-officeRetentionMs));
  const entries=await listOffice(folder);
  await Promise.all(entries.flatMap(entry=>{
    const prefix=Number(entry.name.split('.')[0]);
    if(!Number.isSafeInteger(prefix)||prefix>=cutoff||prefix===current)return [];
    if(entry.isFile()&&bucketPattern.test(entry.name))return [unlink(join(folder,entry.name)).catch(()=>{})];
    if(entry.isDirectory()&&bucketLockPattern.test(entry.name))return [rmdir(join(folder,entry.name)).catch(()=>{})];
    return [];
  }));
}

export async function recordOfficeHook(folder,payload,now=new Date()) {
  // Reject irrelevant events before creating any file or reading the alias key.
  if(!officeHookEvents.includes(payload?.hook_event_name)||!approvedActor(payload)||
    typeof payload.session_id!=='string'||!rawIdPattern.test(payload.session_id)||!Number.isFinite(+now))return false;
  await mkdir(folder,{recursive:true,mode:0o700});
  if(!(await lstat(folder)).isDirectory())return false;
  const records=normalizeOfficeHook(payload,await officeKey(folder),now);
  if(!records.length)return false;
  return appendOfficeRecords(folder,records,now);
}

// This trusted caller is the existing KRX subscription dispatch wrapper only.
// A fake or omitted spawn signal cannot turn a plan/auth probe into telemetry.
export function createScheduledOfficeObserver(folder,route,{enabled=process.env.MARKET_DESK_OFFICE_ENABLED==='true',
  now=()=>new Date()}={}) {
  if(enabled!==true||!['full','urgent'].includes(route))return null;
  const role=route==='urgent'?'scheduled-urgent':'scheduled-normal',run=randomBytes(8).toString('hex');
  let started=false,finished=false,pending=Promise.resolve(),openingSaved=false;
  const enqueue=kind=>{
    try{
      const at=now(), event=validOfficeEvent({at:at.toISOString(),role,kind,run});
      if(!event)return;
      pending=pending.then(async()=>{
        if(kind!=='start'&&!openingSaved)return;
        await mkdir(folder,{recursive:true,mode:0o700});
        if(!(await lstat(folder)).isDirectory())return;
        const saved=await appendOfficeRecords(folder,[event],at);
        if(kind==='start')openingSaved=saved;
      }).catch(()=>{}); // A display failure must not influence budget, data, or a CLI call.
    }catch{}
  };
  return {
    start(){if(!started&&!finished){started=true;enqueue('start');}},
    finish(kind){if(started&&!finished&&['end','error'].includes(kind)){finished=true;enqueue(kind);}},
    drain(){return pending;},
  };
}

export async function acquireOfficeBucket(lock,{platform=process.platform,create=mkdir,sleep=wait}={}) {
  const windows=platform==='win32', tries=windows?40:24;
  for(let i=0;i<tries;i++){
    try{await create(lock,{mode:0o700});return true;}
    catch(error){
      // Windows may report EPERM while another writer is removing its lock.
      // Retry the atomic mkdir, never delete or bypass somebody else's lock.
      const transient=windows&&error?.code==='EPERM';
      if(!already(error)&&!transient)throw error;
      if(i===tries-1){
        if(transient)throw error; // Persistent permission failures stay failures.
        return false;
      }
      await sleep((windows?9:6)+i%5);
    }
  }
  return false;
}

async function appendOfficeRecords(folder,records,now) {
  const number=minute(now), file=join(folder,number+'.ndjson'), lock=join(folder,number+'.lock');
  if(!await acquireOfficeBucket(lock))return false;
  try{
    const raw='\n'+records.map(event=>JSON.stringify(event)).join('\n')+'\n';
    const info=await lstat(file).catch(error=>{if(missing(error))return null;throw error;});
    if(info&&!info.isFile())return false;
    if((info?.size??0)+Buffer.byteLength(raw)>officeBucketLimit)return false;
    await appendFile(file,raw,{encoding:'utf8',mode:0o600});
    if(!info)await expireOfficeBuckets(folder,now,number);
    return true;
  }finally{
    // An interrupted process can block only its current minute, never an unbounded future run.
    await rmdir(lock).catch(()=>{});
  }
}

export async function readOfficeState(folder,now=new Date()) {
  const cutoff=+now-officeRetentionMs;
  const min=minute(cutoff), max=minute(now);
  const rootInfo=await lstat(folder).catch(error=>{if(missing(error))return null;throw error;});
  const entries=(rootInfo?.isDirectory()?await listOffice(folder):[]).filter(item=>{
    if(!item.isFile()||!bucketPattern.test(item.name))return false;
    const m=Number(item.name.split('.')[0]);return m>=min&&m<=max;
  }).sort((a,b)=>Number(b.name.split('.')[0])-Number(a.name.split('.')[0]));
  const rows=[];
  for(const {name} of entries){
    const file=join(folder,name);
    try{
      const info=await lstat(file);
      if(!info.isFile()||info.size>officeBucketLimit)continue;
      const raw=await readFile(file,'utf8');
      if(Buffer.byteLength(raw)>officeBucketLimit)continue;
      const lines=raw.endsWith('\n')?raw.trimEnd().split('\n'):raw.split('\n').slice(0,-1);
      const bucket=lines.flatMap(line=>{
        try {
          const event=validOfficeEvent(JSON.parse(line));
          const at=event&&Date.parse(event.at);
          return event&&at>=cutoff&&at<=+now&&minute(at)===Number(name.split('.')[0])?[event]:[];
        }catch{return [];}
      }).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
      rows.unshift(...bucket);
      if(rows.length>=officeEventLimit)break;
    }catch(error){if(!missing(error))throw error;}
  }
  const events=rows.slice(-officeEventLimit),lastEventAt=events.at(-1)?.at??null;
  return {version:1,mode:'live',source:'claude-code-hooks',serverAt:now.toISOString(),lastEventAt,
    stale:!lastEventAt||+now-Date.parse(lastEventAt)>officeFreshMs,events};
}
