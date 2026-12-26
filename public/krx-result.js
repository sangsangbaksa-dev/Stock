import {time} from './comparison.js';
import {groupKrxSectors} from './krx-industry.js';
import {juryRoles,krxBarMs,krxReviewPolicy,priceOrigin,validateTradeCase} from './trade-case.js';

export const krxSymbol=value=>typeof value==='string' && /^[0-9A-Z]{6}$/.test(value) && /\d/.test(value);

function hasKrxJury(row,action) {
  const votes=row.votes;
  if (!Array.isArray(votes) || votes.length>3 || new Set(votes.map(v=>v?.voter)).size!==votes.length) return false;
  if (votes.some(v=>!juryRoles.includes(v?.voter) || !['buy','sell','hold'].includes(v.action)
      || !Array.isArray(v.origins) || v.origins.length!==1 || v.origins[0]!==priceOrigin(row.symbol))) return false;
  return votes.filter(v=>v.action===action).length>=2;
}

function validUrgentRiskReview(row) {
  const review=row.riskReview;
  return review?.role==='독립 위험' && review.verdict==='allow' && review.origin===priceOrigin(row.symbol)
    && typeof review.note==='string' && !!review.note.trim() && review.note.length<=600;
}

export function assertApprovedRiskTarget(row) {
  if (row.riskReview?.targetBps!==row.targetBps) throw Error('독립 위험 검토가 승인한 목표 비중과 변경안이 일치해야 합니다.');
}

// Shared record-time evidence gate: the browser may preview it, but only
// the terminal verifies and records an actual manual review receipt.
export function assertFreshDecision(result,now) {
  if (result.observationOnly===true || result.engine==='local-rules' || result.ruleBased===true) {
    throw Error('관찰 전용 결과는 수동 판정 원장에 기록할 수 없습니다.');
  }
  if(result.state!=='complete')throw Error('시세 점검이 완료된 결과만 새 수동 판정으로 기록할 수 있습니다. 실패 또는 미확인 점검은 다시 확인하세요.');
  const nowAt=now.getTime(), checked=time(result.checkedAt);
  if (!(nowAt>=checked && nowAt-checked<krxBarMs)) throw Error('지난 회차 또는 미래 점검은 새 판정으로 기록할 수 없습니다.');
  for (const row of result.rows) {
    if (!Object.hasOwn(row,'targetBps') || row.targetBps===row.currentBps) continue;
    if (row.route==='urgent') assertApprovedRiskTarget(row);
    const quote=time(row.quoteAt);
    if (!(nowAt>=quote && nowAt-quote<krxBarMs)) throw Error('기록 시점에 30분 이상 지난 시세는 다시 점검하세요.');
  }
}

const valid=bps=>Number.isInteger(bps) && bps>=0 && bps<=10000;
const exposureKey='전체 비중·업종 확인 필요 (보유 최대 10개, 종목·업종 30%, 현금 최소 20%)';
const maxExposure=3000;

// Public renderer and local ledger must use the same conservative aggregate exposure check.
export function validateKrxAllocation(rows,{allowUnverifiedObservation=false}={}) {
  const weight=row=>Object.hasOwn(row,'targetBps')?row.targetBps:row.currentBps;
  const trades=rows.filter(row=>weight(row)!==row.currentBps);
  // A no-change observation may report invalid inputs as unverified; no
  // trading decision or calculated cash can use such inputs.
  if(allowUnverifiedObservation&&!trades.length)return;
  // Even a hold-only file is not a valid non-margin snapshot if its known
  // positive shares total more than the entire account. Unknown weights
  // may remain in a no-change observation, but cannot hide that conflict.
  if(rows.reduce((n,r)=>n+(valid(r.currentBps)?r.currentBps:0),0)>10000||
     rows.reduce((n,r)=>n+(valid(weight(r))?weight(r):0),0)>10000)throw Error('보유 비중 합계가 100%를 초과합니다. '+exposureKey);
  if (!trades.length) return;
  if (rows.some(row=>!valid(row.currentBps)||!valid(weight(row)))) throw Error(exposureKey);
  const labels=groupKrxSectors(rows), before=new Map(), after=new Map();
  let invested=0, held=0, installed=0;
  rows.forEach((row,i)=>{
    const previous=row.currentBps,next=weight(row),group=labels[i];
    if (next) {
      if (!group) throw Error(exposureKey);
      held++;
      invested+=next;
      after.set(group,(after.get(group)??0)+next);
    }
    installed+=previous;
    if (previous&&group) before.set(group,(before.get(group)??0)+previous);
  });
  if (held>10||invested>8000||installed>10000 ||
      rows.some((row,i)=>row.currentBps>0&&!labels[i])&&trades.some(row=>weight(row)>row.currentBps)) throw Error(exposureKey);
  const priorExcess=rows.some(row=>row.currentBps>maxExposure)||[...before.values()].some(bps=>bps>maxExposure);
  if (!priorExcess) {
    if (rows.some(row=>weight(row)>maxExposure)||[...after.values()].some(bps=>bps>maxExposure)) throw Error(exposureKey);
    return;
  }
  // Permit de-risking of a legacy breach, not reallocating, worsening or opening a new breach.
  const reducesKnownBreach=rows.some(row=>row.currentBps>maxExposure&&weight(row)<row.currentBps)||
    [...before].some(([group,bps])=>bps>maxExposure&&(after.get(group)??0)<bps);
  if (!reducesKnownBreach||trades.some(row=>weight(row)>row.currentBps)||
      rows.some(row=>weight(row)>Math.max(maxExposure,row.currentBps))||
      [...after].some(([group,bps])=>bps>Math.max(maxExposure,before.get(group)??0))) throw Error(exposureKey);
}

export function validateKrxTargets(rows,checkedAt,state,policy,options) {
  for (const row of rows) {
    if (row.route==='urgent' && row.votes!=null && (!Array.isArray(row.votes)||row.votes.length)) {
      throw Error('긴급 경로에는 토론이나 배심을 기록할 수 없습니다.');
    }
    if (row.route==='debate' && (row.trigger!=null||row.newsAt!=null||row.riskReview!=null)) {
      throw Error('긴급 신호 또는 독립 위험 기록을 일반 토론에 사용할 수 없습니다.');
    }
    if (row.route!=='urgent'&&row.riskReview!=null) throw Error('독립 위험 검토는 긴급 경로에만 기록할 수 있습니다.');
    const current=row.currentBps;
    if (current!=null && !valid(current)) throw Error('현재 비중은 정수 bp로 입력하세요.');
    const target=Object.hasOwn(row,'targetBps')?row.targetBps:current;
    if (Object.hasOwn(row,'targetBps') && !valid(target)) throw Error('목표 비중 오류');
    if (target!==current) {
      const age=time(checkedAt)-time(row.quoteAt);
      const action=target>current?'buy':'sell';
      if (state!=='complete' || current==null || row.route==='skip' || !(age>=0 && age<krxBarMs)
          || typeof row.reason!=='string' || !row.reason.trim() || typeof row.invalidate!=='string' || !row.invalidate.trim()) throw Error('비중 변경에는 최신 시세와 판단 근거·무효화 조건이 필요합니다.');
      if (row.route==='urgent' && !(row.trigger==='price'&&row.newsAt==null || row.trigger==='news'&&
          time(row.quoteAt)>time(row.newsAt)&&time(row.quoteAt)-time(row.newsAt)<=5400000)) {
        throw Error('긴급 근거와 시세 시각을 확인하세요.');
      }
      if (row.route==='urgent'&&!validUrgentRiskReview(row)) throw Error('긴급 비중 변경에는 독립 위험 검토와 시세 근거가 필요합니다.');
      if (row.route==='urgent' && Object.hasOwn(row.riskReview,'targetBps')) assertApprovedRiskTarget(row);
      if (policy!==krxReviewPolicy) throw Error('비중 변경을 표시하려면 최신 한국장 점검으로 다시 검증하세요.');
      validateTradeCase(row);
      if (row.route==='debate' && !hasKrxJury(row,action)) {
        throw Error('일반 비중 변경에는 점검 시세 근거 ID를 인용한 같은 방향의 독립 배심 2표가 필요합니다.');
      }
    }
  }
  validateKrxAllocation(rows,options);
}
