// The notification publisher has no broker, order ticket or passkey capability.
import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {projectReview} from './astra-review-card.js';
import {candidate} from './stock-live-desk.js';
import {latestSnapshot,draftStatus} from './stock-handoff.js';
import {draftFor} from './stock-claude-draft.js';
import {readKrxOperatingCalendar} from './krx-market-calendar.js';
import {getOperatorCommand} from './krx-operator-command.js';
import {seoulDay} from './krx-universe.js';

const read=async path=>JSON.parse(await readFile(path,'utf8'));
export async function separateDeskActive(root){
  const other=join(root,'desk-app');
  try{
    const state=await read(join(other,'state.json'));
    return state?.version!==1||state.key!==null||state.stop?.active!==false||
      !Array.isArray(state.orders)||state.orders.length!==0;
  }catch(e){
    if(e.code!=='ENOENT')return true;
    try{await lstat(join(other,'state.marker'));return true;}catch(error){return error.code!=='ENOENT';}
  }
}
export function deadline(at){
  return Math.min(Date.parse(at)+300000,Date.parse(seoulDay(new Date(at))+'T15:10:00+09:00'));
}
async function allowed(folder,now){
  try{await lstat(join(folder,'KIS.STOP'));return false;}catch(e){if(e.code!=='ENOENT')return false;}
  return (await readKrxOperatingCalendar(folder))[seoulDay(now)]!==null&&
    (await getOperatorCommand(folder,now)).mode==='normal';
}
// Share the same eligibility checks with the owner UI. Actual funds, quote and
// risk checks are separate and still required at GO.
export async function approvalView({root,folder,state,now}){
  const dir=join(root,'paper-sync'),conflict=await separateDeskActive(root);
  const empty={data:null,claude:'waiting',conflict};
  try{
    const snap=await latestSnapshot(dir),data=projectReview(snap.view);
    const record=await draftStatus(dir,data.at);
    const expired=+now>=deadline(data.at);
    const enabled=!!state?.key?.id&&!conflict&&!expired&&record?.status==='ready'&&
      Array.isArray(state.orders)&&state.orders.every(o=>o.fill)&&await allowed(folder,now);
    for(const r of data.rows){
      r.enabled=false;
      if(!enabled||r.phase!=='candidate')continue;
      try{
        candidate(snap,r.id,now);
        draftFor(record,r,data.at);
        r.enabled=!state.orders.some(o=>o.id===r.id);
      }catch{}
    }
    return {data,claude:expired?'expired':record?.status??'waiting',conflict,deadline:deadline(data.at)};
  }catch{return empty;}
}
