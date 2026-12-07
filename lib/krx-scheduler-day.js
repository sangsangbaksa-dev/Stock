import {join} from 'node:path';
import {krxSessionBounds,krxSessionWindow} from './krx-feed.js';
import {readKrxSchedulerReceipt,saveKrxSchedulerReceipt,saveKrxSchedulerData} from './krx-scheduled-tick.js';
import {seoulDay} from './krx-universe.js';
import {countKrxSchedulerDay,parseKrxSchedulerReceipt,schedulerEmptySlotState,schedulerSlotMs as width,schedulerDelayMs as delay} from '../public/krx-scheduler-report.js';

const parts=new Set(['rules','watched','partial-watch','no-opinion']);
const iso=time=>new Date(time).toISOString();
const folder=(root,day)=>join(root,day,'scheduler');
const receiptPath=(dir,slot)=>join(dir,iso(slot).slice(11,16).replace(':','')+'Z.json');
const good=x=>x?.state==='completed'&&parts.has(x.attempts.at(-1).state);

export function validKrxSchedulerDay(day) {
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const time=Date.parse(day+'T00:00:00Z');
  return Number.isFinite(time)&&iso(time).slice(0,10)===day;
}
export async function archiveKrxScheduledTick(root,receipt,calendar) {
  const window=krxSessionWindow(new Date(receipt.startedAt),calendar);
  if(!window||Date.parse(receipt.slotAt)!==window.slot)return false;
  const dir=folder(root,window.day),path=receiptPath(dir,window.slot);
  let previous;
  try { previous=await readKrxSchedulerReceipt(root,path); }
  catch(error){
    // Don't erase a corrupt local artifact automatically.
    if(error?.code)throw error;
    return false;
  }
  if(good(previous)||(!good(receipt)&&previous?.state==='completed'))return true;
  await saveKrxSchedulerReceipt(dir,receipt,path);
  return true;
}

// Only the normal scheduler calls this under its exclusive OS lock. The slot file
// is the canonical history; the day summary and latest pointer are projections.
// Do not infer an observation from a packet, auto health, a filename, or a retry.
export async function persistKrxScheduledTick(root,value,calendar) {
  const receipt=parseKrxSchedulerReceipt(value);
  if(calendar){
    const touched=new Set();
    // A syntactically valid calendar file can still contain an invalid time for
    // one date. It must not prevent recording an actual, potentially failed
    // attempt, or be mistaken for permission to archive a slot.
    const windowFor=candidate=>{
      try {
        const window=krxSessionWindow(new Date(candidate.startedAt),calendar);
        return window?.slot===Date.parse(candidate.slotAt)?window:null;
      }catch{return null;}
    };
    // Upgrade path: older releases could publish their latest receipt first,
    // then stop before archiving it. Only recover that exact local receipt,
    // never an invented run or a slot excluded by the current local calendar.
    let previous=null;
    try{previous=await readKrxSchedulerReceipt(root);}
    catch(error){if(error.code)throw error;} // malformed latest is not proof
    if(previous&&Date.parse(previous.finishedAt)<=Date.parse(receipt.startedAt)){
      const window=windowFor(previous);
      if(window){
        const path=receiptPath(folder(root,window.day),window.slot);
        let absent=false;
        try{absent=(await readKrxSchedulerReceipt(root,path))===null;}
        catch(error){if(error.code)throw error;} // preserve corrupt history, don't reconstruct it
        if(absent&&await archiveKrxScheduledTick(root,previous,calendar))touched.add(window.day);
      }
    }
    const currentWindow=windowFor(receipt);
    if(currentWindow&&await archiveKrxScheduledTick(root,receipt,calendar))touched.add(currentWindow.day);
    for(const day of touched){
      const dir=folder(root,day),report=await krxSchedulerDayReport(root,{day,calendar});
      await saveKrxSchedulerData(dir,report,join(dir,'day-report.json'));
    }
  }
  await saveKrxSchedulerReceipt(root,receipt);
}

// Called with the same lock as the normal scheduler. This only regenerates an
// explicitly requested export; it never rewrites the source per-slot receipts.
export async function repairKrxSchedulerDayReport(root,{day,calendar,now=new Date()}){
  if(!validKrxSchedulerDay(day)||day>seoulDay(now))throw Error('repair-day');
  const report=await krxSchedulerDayReport(root,{day,calendar,now});
  if(report.calendar!=='planned-session'||!report.slots.some(s=>s.attempts>0&&Date.parse(s.dueAt)<=+now))
    throw Error('repair-day');
  const dir=folder(root,day);
  await saveKrxSchedulerData(dir,report,join(dir,'day-report.json'));
  return report;
}

export async function krxSchedulerDayReport(root,{day=seoulDay(new Date()),calendar,now=new Date()}={}){
  if(!validKrxSchedulerDay(day))throw Error('Use a valid KST date: YYYY-MM-DD.');
  const window=krxSessionBounds(day,calendar), slots=[], asOf=+now;
  if(window)for(let slot=window.start+width;slot<=window.end;slot+=width){
    const at=iso(slot), dueAt=iso(slot+delay),emptyState=schedulerEmptySlotState(slot+delay,asOf);
    // A date's archive is not evidence for windows that haven't opened yet.
    if(emptyState==='upcoming'){
      slots.push({at,dueAt,state:'upcoming',outcome:null,attempts:0});
      continue;
    }
    let receipt;
    try { receipt=await readKrxSchedulerReceipt(root,receiptPath(folder(root,day),slot)); }
    catch {slots.push({at,dueAt,state:'unreadable'});continue;}
    if(receipt&&(receipt.slotAt!==at||Date.parse(receipt.startedAt)>asOf||Date.parse(receipt.finishedAt)>asOf)){
      // Import clock tolerance is not permission to count unfinished/future observations.
      slots.push({at,dueAt,state:'unreadable'});
      continue;
    }
    const state=receipt?receipt.state:emptyState;
    slots.push({at,dueAt,state,outcome:receipt?.attempts.at(-1).state??null,attempts:receipt?.attempts.length??0});
  }
  return {version:1,kind:'krx-scheduler-day',market:'KRX',day,generatedAt:now.toISOString(),
    calendar:window?'planned-session':'confirmed-closed',
    summary:countKrxSchedulerDay(slots),slots};
}
