import {readKrxAutoRecovery} from './krx-auto.js';
import {readKrxBudgetStatus} from './krx-budget-store.js';
import {seoulDay} from './krx-universe.js';
import {usageMaxAgeMs} from '../public/krx-budget.js';
import {krxBarMs} from '../public/trade-case.js';
import {krxReadinessStamp,normaliseKrxAutoReadiness} from '../public/krx-auto-readiness.js';

export async function readKrxAutoReadiness(folder,{now=new Date(),source,check,enabled,feedBlocked=false,failureKind=null},{
  budget=readKrxBudgetStatus,recovery=readKrxAutoRecovery,
}={}) {
  const day=seoulDay(now),stamp=check?.nextModelSlotAt,candidate=Date.parse(stamp);
  const nextSlotAt=source==='scheduled'&&krxReadinessStamp(stamp)&&candidate>+now&&
    candidate%krxBarMs===0&&candidate<=+now+krxBarMs&&seoulDay(new Date(candidate))===day?stamp:null;
  let usageExpiresAt=null,recoveryPending=false;
  const result=state=>normaliseKrxAutoReadiness({state,nextSlotAt,usageExpiresAt,recoveryPending,failureKind});
  if(feedBlocked)return result('feed-blocked');
  try {
    const status=await budget(folder,now);
    const last=Date.parse(status.usageAt);
    if(krxReadinessStamp(status.usageAt)&&last<=+now&&seoulDay(new Date(last))===day) {
      usageExpiresAt=new Date(last+usageMaxAgeMs).toISOString();
    }
    if(!enabled) return result('disabled');
    if(status.stopped) return result('stopped');
    const recoveryRecord=await recovery(folder,day);
    if(recoveryRecord?.state==='retrying') return result('stopped');
    recoveryPending=recoveryRecord?.state==='waiting';
    if(!nextSlotAt) return result('schedule-unknown');
    if(!usageExpiresAt||candidate>Date.parse(usageExpiresAt)) return result('usage-required');
    const prospective=await budget(folder,new Date(candidate));
    if(prospective.stopped) {recoveryPending=false;return result('stopped');}
    return result(prospective.tier==='observe'?'budget-blocked':'conditional');
  } catch { return result('unavailable'); }
}
