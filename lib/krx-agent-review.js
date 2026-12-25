import {planKrxPortfolio,maxKrxDebates,maxKrxHoldings} from '../public/krx-sweep.js';
import {krxSymbol} from '../public/krx-result.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {krxEntryStatus} from './krx-universe.js';
import {commandAllows} from './krx-operator-command.js';
import {hasKrxFrozenIndependentBasis} from './krx-manual-proof.js';
import {krxPostEventStatus} from '../public/krx-event-guard.js';
import {threeStrike} from '../public/krx-three-strike.js';

import {krxReviewRoles} from '../public/krx-review-roles.js';
export {krxReviewRoles};

const ordinaryRoles=Object.freeze(['triage','midterm','pro','con','evidence','risk','counter','judge','validate']);
const emergencyRoles=Object.freeze(['emergency','judge','validate']);

function readDataHoldingObservation(packet,now){
  const {draft,portfolioBaseline:baseline}=packet;
  const at=Date.parse(draft.checkedAt),age=+now-at;
  const symbols=baseline?.symbols;
  if(draft.state!=='complete'||draft.reviewPolicy!==krxReviewPolicy||!(age>=0&&age<krxBarMs)||
      baseline?.version!==1||!['configured','paper'].includes(baseline.source)||
      !Array.isArray(symbols)||symbols.length>maxKrxHoldings||new Set(symbols).size!==symbols.length||!symbols.every(krxSymbol)||
      !Array.isArray(draft.rows)||!draft.rows.length||!draft.rows.every(row=>krxSymbol(row?.symbol))||
      new Set(draft.rows.map(row=>row.symbol)).size!==draft.rows.length||
      !Array.isArray(packet.facts)||!Array.isArray(packet.daily)) return null;
  const {sweep}=planKrxPortfolio(packet,now);
  const rowBySymbol=new Map(draft.rows.map(row=>[row.symbol,row]));
  const holdingAlerts={source:sweep.source,verifiedUrgent:[],unverified:[]};
  for(const {symbol,state,route,reason} of sweep.positions){
    if(state==='unverified') holdingAlerts.unverified.push({symbol,reason});
    else if(route==='urgent') holdingAlerts.verifiedUrgent.push({symbol,trigger:rowBySymbol.get(symbol).trigger});
  }
  return {sweep,holdingAlerts};
}

// Saved kr:audit output is optional. Without it the streak is reported as unknown and the
// plan keeps its previous behaviour; a malformed file is unknown too, never a clean record.
export function krxAgentReviewStrike(audit,now=Date.now()){
  if(audit===undefined||audit===null)return {state:'not-provided'};
  try{
    const {state,streak,scored,limit}=threeStrike(audit.rounds,{evidenceAsOf:audit.evidenceAsOf,now:+now});
    return {state,streak,scored,limit};
  }catch{return {state:'unreadable'};}
}

export function prepareKrxAgentReview(packet,command,now=new Date(),{audit=null}={}){
  const base={version:1,kind:'krx-agent-review-plan',market:'KRX',mode:'paper-only',noLiveOrders:true,
    modelInvoked:false,claimReserved:false,maxHoldings:maxKrxHoldings,
    ...(packet?.dilutionWatch&&typeof packet.dilutionWatch==='object'?{dilutionWatch:packet.dilutionWatch}:{})};
  const stop=(route,reason,sweep)=>({...base,route,reason,
    checkedHoldings:sweep?.verified??0,expectedHoldings:sweep?.expected??0});
  if(packet?.draft?.market==='KRX'&&packet.mode==='data'){
    // A scan can return data-only because the all-holdings check found missing evidence.
    // Recalculate local observations, without opening either model review path.
    const observation=readDataHoldingObservation(packet,now);
    if(observation){
      const {sweep,holdingAlerts}=observation;
      return {...stop('status-only',sweep.reason??'새 한국장 자료는 확인했지만 모델 검토나 검토권 발급 대상은 아닙니다.',sweep),holdingAlerts};
    }
  }
  if(packet?.draft?.market!=='KRX'||!['full','urgent'].includes(packet.mode))
    return stop('status-only','검증할 새 한국장 원본 점검이 없습니다.');
  const plan=planKrxPortfolio(packet,now);
  if(!plan.sweep.complete)return stop('rules',plan.sweep.reason,plan.sweep);
  if(plan.sweep.source!=='configured')return stop('rules','참고 바스켓은 관찰만 합니다. 설정된 보유나 전액 현금이 필요합니다.',plan.sweep);
  const route=packet.mode==='urgent'||plan.urgent.length>0?'urgent':'ordinary';
  const eligible=route==='urgent'?plan.urgent:plan.ordinary;
  if(!commandAllows(command??{mode:'observe-only'},route))
    return stop('rules','현재 로컬 운용 명령은 이 모델 검토 경로를 허용하지 않습니다.',plan.sweep);
  const held=new Set(plan.sweep.positions.map(x=>x.symbol));
  const strike=krxAgentReviewStrike(audit,now);
  const dailyBars=new Map(packet.daily.map(item=>[item?.symbol,item?.bars]));
  const screened=eligible.flatMap(symbol=>{
    const row=packet.draft.rows.find(item=>item.symbol===symbol);
    const {status}=krxEntryStatus(packet,row);
    // Same ceiling as the triage screen and kr:validate: a recent shock or missing daily bars
    // cannot reach an increase debate. Planning one would only spend Fable/Opus on a change
    // the validator rejects. Held names may still be reviewed for a reduction.
    const event=krxPostEventStatus(dailyBars.get(symbol));
    const postEvent=event.status==='event'?{date:event.date,moveBps:event.moveBps,volumeRatio:event.volumeRatio}:event.status;
    // After three cost-adjusted losses in a row, no new exposure is debated until a scored
    // decision breaks the streak. Reductions of held names stay reviewable.
    // A confirmed new-share listing or dilutive filing in the last 120 sessions also blocks increases.
    const diluted=packet.dilution?.[symbol]?.status==='dilution';
    const d=packet.dilution?.[symbol];
    const dilution=d?.status==='dilution'?{status:'dilution',source:d.source,date:d.date}:{status:['clear','partial'].includes(d?.status)?d.status:'unknown'};
    if(status==='clear'&&event.status==='clear'&&!diluted&&!['safety','unreadable'].includes(strike.state))return [{symbol,scope:'paper-increase-review',postEvent,dilution}];
    if((status==='clear'||status==='blocked')&&held.has(symbol))return [{symbol,scope:'reduce-only',postEvent,dilution}];
    return [];
  });
  // An urgent packet without an eligible urgent symbol cannot borrow the general path.
  if(!screened.length)return {...stop('hold','검토권 요청에 필요한 적격 종목이 없어 비중을 유지합니다.',plan.sweep),threeStrike:strike};
  const selected=route==='urgent'?screened.slice(0,1):screened.map(candidate=>({...candidate,
    paperChangeProof:hasKrxFrozenIndependentBasis(packet,candidate.symbol,packet.draft.checkedAt)?'pinned-pair':'missing-pinned-pair'}));
  const evidenceReadyDebates=route==='ordinary'?Math.min(maxKrxDebates,selected.filter(c=>c.paperChangeProof==='pinned-pair').length):null;
  if(evidenceReadyDebates===0)return {...stop('hold','동결한 가격과 해당 종목의 공식 공시가 함께 있는 후보가 없어 일반 변경 검토를 열지 않습니다.',plan.sweep),
    candidates:selected,maxDebates:0,evidenceReadyDebates:0,stages:[],threeStrike:strike};
  return {...base,route,reason:null,checkedHoldings:plan.sweep.verified,expectedHoldings:plan.sweep.expected,
    candidates:selected,threeStrike:strike,maxDebates:evidenceReadyDebates??0,...(evidenceReadyDebates===null?{}:{evidenceReadyDebates}),
    claimMode:route==='ordinary'?'full':'urgent',requiresExplicitUrgentStart:route==='urgent',
    stages:(route==='urgent'?emergencyRoles:ordinaryRoles).map(key=>krxReviewRoles[key]),
    optionalAfterValidation:krxReviewRoles.report,
    optionalStrategyAfterValidation:krxReviewRoles.strategy,
    instruction:'계획은 허가가 아닙니다. 실제 검토권의 반환 종목·scope·비용·한도를 다시 확인합니다.'};
}
