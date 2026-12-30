// An operations drill, not a return forecast. All prices, decisions, approvals,
// account balances and messages are synthetic. No external data or credentials.
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syntheticKisCycle} from './krx-kis-demo.js';
import {inspectKisJournal,readSyntheticKisFills,recordKisOutcome,reserveKisIntent} from './krx-kis-journal.js';
import {kisPreviewLimits} from './krx-kis-plan.js';
import {syntheticKisWeek} from './krx-kis-synthetic-decision.js';
import {reconcileSyntheticKisFill,syntheticKisAcknowledgement,syntheticKisFill} from './krx-kis-synthetic-fill.js';

const startCashKrw=4_000_000,price=70_000,oneWayCostBps=10;
const {maxDailyKrw,maxOrdersPerDay}=kisPreviewLimits;
const limits={maxDailyKrw,maxOrdersPerDay};
const check=value=>{if(!value)throw Error('합성 5거래일 원장 대조에 실패했습니다.');};
const dayAt=(day,time)=>new Date(day+'T'+time+'+09:00');
const script=[
  {side:'buy',event:'fill',ordered:4,before:0,filled:4,after:4},
  {side:'sell',event:'lost-ack',ordered:4,before:4,filled:1,after:3,cancelled:3},
  {side:'sell',event:'halt',before:3},
  {side:'sell',event:'reject',ordered:3,before:3,filled:0,after:3,rejected:3},
  {side:'sell',event:'fill',ordered:3,before:3,filled:3,after:0}
];

// Cash is a projection of the committed fills, never a second, independently
// updated ledger. A process may exit after COMMIT and before seeing the reply.
export function replaySyntheticKisAccount(folder,now){
  const account={cash:startCashKrw,shares:0,cost:0,executed:0};
  for(const fill of readSyntheticKisFills(folder,now)){
    check(fill.symbol==='005930'&&fill.limitKrw===price&&fill.beforeShares===account.shares);
    const gross=fill.shares*price,fee=Math.ceil(gross*oneWayCostBps/10000);
    const sign=fill.side==='buy'?1:-1;
    account.shares+=sign*fill.shares;
    account.cash-=sign*gross+fee;
    account.cost+=fee;
    account.executed+=fill.shares;
    check(account.cash>=0&&account.shares>=0&&account.shares*price+account.cash+account.cost===startCashKrw);
  }
  return account;
}

function bookFill(folder,scenario,account,now){
  const result=reconcileSyntheticKisFill(folder,syntheticKisFill(scenario),now);
  Object.assign(account,replaySyntheticKisAccount(folder,now));
  check(account.shares===result.heldShares);
  return result;
}

export async function rehearseKisWeek(){
  const root=await mkdtemp(join(tmpdir(),'stock-kis-week-'));
  const days=[];
  let account,overnight,duplicateBlocks=0,requested=0,cancelled=0,rejected=0,readSteps=0;
  try{
    for(const [i,day] of syntheticKisWeek.entries()){
      const scenario={...script[i],day},states=[];
      const start=dayAt(day,'09:05:00'),opening=inspectKisJournal(root,start);
      account=replaySyntheticKisAccount(root,start);
      check(!opening.dayCount&&Boolean(overnight)===Boolean(opening.unresolved));
      if(overnight){
        // A new KST date does not release the reservation. Do not infer a
        // rejection from a timeout, or retry before obtaining the lost proof.
        const probe={...overnight.intent,checkedAt:start.toISOString()};
        const blocked=reserveKisIntent(root,probe,start,limits);
        check(blocked.state==='unresolved'&&opening.unresolved.state==='unknown');
        const recovered=bookFill(root,overnight.scenario,account,dayAt(day,'09:06:00'));
        check(recovered.state==='cancelled'&&recovered.addedShares===1);
        cancelled+=overnight.scenario.cancelled;
        states.push('blocked-overnight','prior-partial-cancelled');
        overnight=null;
      }
      check(scenario.before===account.shares);
      const folder=join(root,day);
      await mkdir(folder,{mode:0o700});
      const currentBps=Math.round(account.shares*price*10000/(account.cash+account.shares*price));
      const {plan,now,calls}=await syntheticKisCycle(folder,scenario.side,
        {day,currentBps,shares:account.shares,cash:account.cash,openingKrw:account.cash+account.shares*price,
          halted:scenario.event==='halt'});
      readSteps+=calls.length;
      if(scenario.event==='halt'){
        check(plan.state==='blocked'&&plan.reason==='market-risk');
        states.push(plan.reason);
      }else{
        check(plan.source==='synthetic'&&plan.state==='preview'&&plan.intent.shares===scenario.ordered);
        const intent={...plan.intent,initialShares:account.shares};
        const prior=reserveKisIntent(root,intent,now,limits);
        check(prior.state==='reserved');
        states.push(prior.state);
        requested+=intent.shares;
        const ackAt=new Date(+now+2000);
        const outcome=scenario.event==='lost-ack'?{state:'unknown'}:syntheticKisAcknowledgement(syntheticKisFill(scenario));
        const ack=recordKisOutcome(root,prior.id,outcome,ackAt);
        check(!ack.filledShares&&reserveKisIntent(root,intent,ackAt,limits).state==='duplicate');
        duplicateBlocks++;states.push(ack.state);
        if(ack.state==='unknown')overnight={scenario,intent};
        else{
          if(scenario.event==='fill'){
            const partial={...scenario,filled:1,after:scenario.before+(scenario.side==='buy'?1:-1)};
            const once=bookFill(root,partial,account,new Date(+now+3000));
            const twice=bookFill(root,partial,account,new Date(+now+4000));
            check(once.state==='partial'&&twice.addedShares===0);
            states.push('partial','duplicate-fill-ignored');
          }
          const done=bookFill(root,scenario,account,new Date(+now+5000));
          check(done.state===(scenario.event==='reject'?'rejected':'filled'));
          rejected+=scenario.rejected??0;
          states.push(done.state);
        }
      }
      const end=inspectKisJournal(root,dayAt(day,'15:40:00'));
      check(end.dayCount===(scenario.event==='halt'?0:1)&&end.dayNotionalKrw===(scenario.ordered??0)*price&&
        end.dayCount<=maxOrdersPerDay&&end.dayNotionalKrw<=maxDailyKrw&&Boolean(end.unresolved)===Boolean(overnight));
      days.push({day,states,requestedShares:scenario.ordered??0,unresolved:end.unresolved!==null,
        confirmedShares:overnight?null:account.shares,confirmedCashKrw:overnight?null:account.cash});
    }
    const final=inspectKisJournal(root,dayAt(syntheticKisWeek.at(-1),'16:00:00'));
    check(final.count===4&&!final.unresolved&&duplicateBlocks===4&&readSteps===40&&
      requested===account.executed+cancelled+rejected&&account.executed===8&&account.shares===0&&account.cost===560);
    return {version:1,kind:'kis-five-session-drill',source:'synthetic',state:'passed',
      credentialRead:false,networkRequests:0,submission:false,liveTrading:false,days,
      totals:{sessions:days.length,simulatedReadSteps:readSteps,reservations:final.count,duplicateBlocks,
        requestedShares:requested,simulatedFilledShares:account.executed,cancelledShares:cancelled,rejectedShares:rejected,
        remainingUnresolved:0,endingShares:account.shares,startCashKrw,endingCashKrw:account.cash,
        simulatedCostKrw:account.cost,oneWayCostBps},
      note:'합성 5거래일 장애 복구 연습입니다. 가격은 고정이고 비용은 예시입니다. 실계좌 손익이나 전략 성과를 뜻하지 않습니다.'};
  }finally{await rm(root,{recursive:true,force:true});}
}
