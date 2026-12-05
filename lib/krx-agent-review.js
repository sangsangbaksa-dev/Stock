import {planKrxPortfolio,maxKrxDebates,maxKrxHoldings} from '../public/krx-sweep.js';
import {krxEntryStatus} from './krx-universe.js';
import {commandAllows} from './krx-operator-command.js';

import {krxReviewRoles} from '../public/krx-review-roles.js';
export {krxReviewRoles};

const ordinaryRoles=Object.freeze(['triage','pro','con','evidence','risk','counter','judge','validate']);
const emergencyRoles=Object.freeze(['emergency','judge','validate']);

export function prepareKrxAgentReview(packet,command,now=new Date()){
  const base={version:1,kind:'krx-agent-review-plan',market:'KRX',mode:'paper-only',noLiveOrders:true,
    modelInvoked:false,claimReserved:false,maxHoldings:maxKrxHoldings};
  const stop=(route,reason,sweep)=>({...base,route,reason,
    checkedHoldings:sweep?.verified??0,expectedHoldings:sweep?.expected??0});
  if(packet?.draft?.market!=='KRX'||!['full','urgent'].includes(packet?.mode))
    return stop('status-only','검증할 새 한국장 원본 점검이 없습니다.');
  const plan=planKrxPortfolio(packet,now);
  if(!plan.sweep.complete)return stop('rules',plan.sweep.reason,plan.sweep);
  if(plan.sweep.source!=='configured')return stop('rules','참고 바스켓은 관찰만 합니다. 설정된 보유나 전액 현금이 필요합니다.',plan.sweep);
  const route=packet.mode==='urgent'||plan.urgent.length>0?'urgent':'ordinary';
  const eligible=route==='urgent'?plan.urgent:plan.ordinary;
  if(!commandAllows(command??{mode:'observe-only'},route))
    return stop('rules','현재 로컬 운용 명령은 이 모델 검토 경로를 허용하지 않습니다.',plan.sweep);
  const held=new Set(plan.sweep.positions.map(x=>x.symbol));
  const screened=eligible.flatMap(symbol=>{
    const row=packet.draft.rows.find(item=>item.symbol===symbol);
    const {status}=krxEntryStatus(packet,row);
    if(status==='clear')return [{symbol,scope:'paper-increase-review'}];
    if(status==='blocked'&&held.has(symbol))return [{symbol,scope:'reduce-only'}];
    return [];
  });
  // An urgent packet without an eligible urgent symbol cannot borrow the general path.
  if(!screened.length)return stop('hold','검토권 요청에 필요한 적격 종목이 없어 비중을 유지합니다.',plan.sweep);
  const selected=route==='urgent'?screened.slice(0,1):screened;
  return {...base,route,reason:null,checkedHoldings:plan.sweep.verified,expectedHoldings:plan.sweep.expected,
    candidates:selected,maxDebates:route==='ordinary'?maxKrxDebates:0,
    claimMode:route==='ordinary'?'full':'urgent',requiresExplicitUrgentStart:route==='urgent',
    stages:(route==='urgent'?emergencyRoles:ordinaryRoles).map(key=>krxReviewRoles[key]),
    optionalAfterValidation:krxReviewRoles.report,
    instruction:'계획은 허가가 아닙니다. 실제 검토권의 반환 종목·scope·비용·한도를 다시 확인합니다.'};
}
