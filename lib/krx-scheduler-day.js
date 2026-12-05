import {join} from 'node:path';
import {krxSessionBounds,krxSessionWindow} from './krx-feed.js';
import {readKrxSchedulerReceipt,saveKrxSchedulerReceipt} from './krx-scheduled-tick.js';
import {seoulDay} from './krx-universe.js';
import {schedulerSlotMs as width,schedulerDelayMs as delay} from '../public/krx-scheduler-report.js';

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

export async function krxSchedulerDayReport(root,{day=seoulDay(new Date()),calendar,now=new Date()}={}){
  if(!validKrxSchedulerDay(day))throw Error('Use a valid KST date: YYYY-MM-DD.');
  const window=krxSessionBounds(day,calendar), slots=[];
  if(window)for(let slot=window.start+width;slot<=window.end;slot+=width){
    const at=iso(slot), dueAt=iso(slot+delay);
    let receipt;
    try { receipt=await readKrxSchedulerReceipt(root,receiptPath(folder(root,day),slot)); }
    catch {slots.push({at,dueAt,state:'unreadable'});continue;}
    if(receipt&&receipt.slotAt!==at){slots.push({at,dueAt,state:'unreadable'});continue;}
    const state=receipt?receipt.state:
      +now<slot+delay?'upcoming':+now<slot+delay+13*60000?'pending':'missing';
    slots.push({at,dueAt,state,outcome:receipt?.attempts.at(-1).state??null,attempts:receipt?.attempts.length??0});
  }
  const count=(...states)=>slots.filter(s=>states.includes(s.state)).length;
  return {version:1,kind:'krx-scheduler-day',market:'KRX',day,generatedAt:now.toISOString(),
    calendar:window?'planned-session':'confirmed-closed',
    summary:{planned:slots.length,recorded:slots.filter(s=>s.attempts>0).length,
      observed:slots.filter(s=>s.state==='completed'&&parts.has(s.outcome)).length,
      problems:count('busy','degraded','missing','unreadable'),pending:count('pending','upcoming')},slots};
}
