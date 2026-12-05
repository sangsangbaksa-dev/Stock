import {execFile} from 'node:child_process';
import {join,resolve} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {acquireKrxSchedulerLock} from '../lib/krx-scan-lock.js';
import {krxSchedulerDayReport,archiveKrxScheduledTick} from '../lib/krx-scheduler-day.js';
import {hasKrxFeedAccess} from '../lib/krx-feed-access.js';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {seoulDay} from '../lib/krx-universe.js';
import {fileURLToPath} from 'node:url';
import {krxSchedulerFreshness,readKrxSchedulerReceipt,runKrxScheduledTick,saveKrxSchedulerReceipt,saveKrxSchedulerData} from '../lib/krx-scheduled-tick.js';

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
        await saveKrxSchedulerReceipt(root,result);
        const calendar=await readKrxOperatingCalendar(root).catch(()=>null);
        // Bad configuration is already represented by the failed check. Preserve
        // the latest attempt, but do not generate a misleading daily schedule.
        if(calendar&&await archiveKrxScheduledTick(root,result,calendar)){
          const day=seoulDay(new Date(result.slotAt)),dir=join(root,day,'scheduler');
          const report=await krxSchedulerDayReport(root,{day,calendar});
          await saveKrxSchedulerData(dir,report,join(dir,'day-report.json'));
        }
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
    const calendar=await readKrxOperatingCalendar(root);
    console.log(JSON.stringify(await krxSchedulerDayReport(root,{day:args[1],calendar})));
  } else throw Error('usage');
} catch(error){
  console.error(error.message==='usage'?'Usage: npm run kr:schedule -- [--status | --day [YYYY-MM-DD]]':'Market Desk scheduler could not record or read its local receipt.');
  process.exitCode=1;
}
