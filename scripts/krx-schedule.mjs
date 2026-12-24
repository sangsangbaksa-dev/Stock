import {execFile} from 'node:child_process';
import {resolve} from 'node:path';
import {mkdir,stat} from 'node:fs/promises';
import {acquireKrxSchedulerLock} from '../lib/krx-scan-lock.js';
import {krxSchedulerDayReport,persistKrxScheduledTick,repairKrxSchedulerDayReport,validKrxSchedulerDay} from '../lib/krx-scheduler-day.js';
import {hasKrxFeedAccess} from '../lib/krx-feed-access.js';
import {krxCalendarNotices,readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {seoulDay} from '../lib/krx-universe.js';
import {fileURLToPath} from 'node:url';
import {krxSchedulerFreshness,readKrxSchedulerReceipt,runKrxScheduledTick} from '../lib/krx-scheduled-tick.js';

const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
const args=process.argv.slice(2);
const auto=fileURLToPath(new URL('./krx-auto.mjs',import.meta.url));
const run=mode=>new Promise(resolveAttempt=>{
  const args=mode==='rules-only'?[auto,'--rules-only']:[auto];
  execFile(process.execPath,args,{env:process.env,windowsHide:true,timeout:360000,maxBuffer:1024*1024,encoding:'utf8'},
    (error,stdout)=>{
      try {
        const result=JSON.parse(stdout);
        resolveAttempt({result,exitCode:error?error.code:0});
      } catch {resolveAttempt(null);}
    });
});
try {
  if(!args.length) {
    await mkdir(root,{recursive:true,mode:0o700});
    const release=await acquireKrxSchedulerLock(root);
    if(!release){
      console.log(JSON.stringify({state:'scheduler-busy'}));
      process.exitCode=1;
    } else try {
      const result=await runKrxScheduledTick({run});
      if(result.state!=='outside-window'){
        const calendar=await readKrxOperatingCalendar(root).catch(()=>null);
        // A missing calendar may record the actual attempt, not a new daily schedule.
        await persistKrxScheduledTick(root,result,calendar);
      }
      if(['busy','degraded'].includes(result.state))process.exitCode=1;
      console.log(JSON.stringify(result));
    } finally {release();}
  } else if(args.length===1&&args[0]==='--status'){
    const now=new Date(),receipt=await readKrxSchedulerReceipt(root);
    const [sourceRecorded,externalModelApproved]=await Promise.all([hasKrxFeedAccess(root,now),
      hasKrxFeedAccess(root,now,{forModel:true})]);
    console.log(JSON.stringify({receipt,freshness:krxSchedulerFreshness(receipt,now),
      feed:{sourceRecorded,externalModelApproved}}));
  } else if(args[0]==='--day'&&args.length<=2){
    if(args[1]!==undefined&&!validKrxSchedulerDay(args[1]))throw Error('day');
    const calendar=await readKrxOperatingCalendar(root);
    console.log(JSON.stringify(await krxSchedulerDayReport(root,{day:args[1],calendar})));
    for(const notice of await krxCalendarNotices(root))console.error(notice);
  } else if(args[0]==='--repair-day'&&args.length===2){
    const day=args[1],before=new Date();
    if(!validKrxSchedulerDay(day)||day>seoulDay(before)||
      !(await stat(root).catch(error=>{if(error.code==='ENOENT')return null;throw error;}))?.isDirectory())
      throw Error('repair-day');
    const release=await acquireKrxSchedulerLock(root);
    if(!release){
      console.log(JSON.stringify({state:'scheduler-busy'}));
      process.exitCode=1;
    } else try {
      const calendar=await readKrxOperatingCalendar(root);
      console.log(JSON.stringify(await repairKrxSchedulerDayReport(root,{day,calendar})));
    } finally {release();}
  } else throw Error('usage');
} catch(error){
  console.error(error.message==='usage'?'Usage: npm run kr:schedule -- [--status | --day [YYYY-MM-DD] | --repair-day YYYY-MM-DD]':
    error.message==='day'?'날짜는 0을 채운 YYYY-MM-DD로 적으세요. 예: npm run kr:schedule -- --day 2026-12-31':
    error.calendar?error.message:
    error.message==='repair-day'?'기존 예약 기록을 확인할 수 있는 한국 거래일만 보고서를 복구할 수 있습니다.':
    'Market Desk scheduler could not record or read its local receipt.');
  process.exitCode=1;
}
