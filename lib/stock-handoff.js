import {readFile,writeFile,rename,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {makeDrafts} from './stock-claude-draft.js';
import {candidate} from './stock-live-desk.js';
import {projectReview} from './astra-review-card.js';
import {getOperatorCommand} from './krx-operator-command.js';
import {readKrxOperatingCalendar} from './krx-market-calendar.js';
import {seoulDay} from './krx-universe.js';

const read=async(dir,file)=>JSON.parse(await readFile(join(dir,file+'.json'),'utf8'));
const check=ok=>{if(!ok)throw Error('handoff blocked');};
export async function latestSnapshot(dir){
  const snap=await read(dir,'desk-candidates');
  const status=await read(dir,'astra-status');
  check(status.state==='simulated'&&status.submission===false&&status.at===snap.view.at&&
    (await read(dir,'summary')).at===status.at);
  return snap;
}
export async function draftStatus(dir,at){
  try{
    const result=await read(dir,'claude-drafts');
    if(result.at===at&&result.source==='claude-code'&&result.submission===false)return result;
  }catch{}
  return null;
}
export async function handoff({dir,folder,clock=()=>new Date(),format}){
  const snap=await latestSnapshot(dir);
  const view=projectReview(snap.view),at=view.at;
  const previous=await draftStatus(dir,at);
  if(previous)return previous.status;
  const save=async data=>{
    const tmp=join(dir,randomUUID()+'.tmp');
    await writeFile(tmp,JSON.stringify(data),{mode:0o600,flag:'wx',flush:true});
    await rename(tmp,join(dir,'claude-drafts.json'));
  };
  const valid=async()=>{
    const now=clock(),age=+now-Date.parse(at),day=seoulDay(now);
    check(age>=0&&age<300000&&day===seoulDay(new Date(at))&&
      (await readKrxOperatingCalendar(folder))[day]!==null&&
      (await getOperatorCommand(folder,now)).mode==='normal');
    try{await lstat(join(folder,'KIS.STOP'));throw Error();}catch(e){check(e.code==='ENOENT');}
    const latest=await latestSnapshot(dir);
    check(JSON.stringify(snap)===JSON.stringify(latest));
    for(const r of view.rows)if(r.phase==='candidate')candidate(snap,r.id,now);
  };
  const status=s=>({at,source:'claude-code',submission:false,status:s,drafts:[]});
  try{
    await valid();
    await save(status('preparing'));
    const record=await makeDrafts(view,format);
    await valid();
    await save(record);
    return record.status;
  }catch{
    if((await read(dir,'summary')).at===at)await save(status('blocked'));
    return 'blocked';
  }
}
