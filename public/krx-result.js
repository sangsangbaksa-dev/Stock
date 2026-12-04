import {time} from './comparison.js';
import {juryRoles,krxBarMs,krxReviewPolicy,priceOrigin,validateTradeCase} from './trade-case.js';

export const krxSymbol=value=>typeof value==='string' && /^[0-9A-Z]{6}$/.test(value) && /\d/.test(value);

export function sectorKey(value) {
  return typeof value==='string' ? value.normalize('NFKC').trim().toLowerCase() : '';
}

export function hasRiskReview(row,origin) {
  const votes=Array.isArray(row.votes)?row.votes.filter(vote=>vote?.voter==='위험'):[];
  const [risk]=votes;
  return votes.length===1 && ['buy','hold','sell'].includes(risk.action) &&
    Array.isArray(risk.origins) && risk.origins.length===1 && risk.origins[0]===origin;
}

function hasKrxJury(row,action) {
  const votes=row.votes;
  if (!Array.isArray(votes) || votes.length>3 || new Set(votes.map(v=>v?.voter)).size!==votes.length) return false;
  if (votes.some(v=>!juryRoles.includes(v?.voter) || !['buy','sell','hold'].includes(v.action)
      || !Array.isArray(v.origins) || v.origins.length!==1 || v.origins[0]!==priceOrigin(row.symbol))) return false;
  return votes.filter(v=>v.action===action).length>=2;
}

export function validateKrxTargets(rows,checkedAt,state,policy) {
  let invested=0,holdings=0,changed=false;
  const sectors=new Map();
  const valid=bps=>Number.isInteger(bps) && bps>=0 && bps<=10000;
  for (const row of rows) {
    const current=row.currentBps;
    if (current!=null && !valid(current)) throw Error('현재 비중은 정수 bp로 입력하세요.');
    const target=Object.hasOwn(row,'targetBps')?row.targetBps:current;
    if (Object.hasOwn(row,'targetBps') && !valid(target)) throw Error('목표 비중 오류');
    if (target!==current) {
      changed=true;
      const age=time(checkedAt)-time(row.quoteAt);
      const action=target>current?'buy':'sell';
      if (state!=='complete' || current==null || row.route==='skip' || !(age>=0 && age<krxBarMs)
          || typeof row.reason!=='string' || !row.reason.trim() || typeof row.invalidate!=='string' || !row.invalidate.trim()) throw Error('비중 변경에는 최신 시세와 판단 근거·무효화 조건이 필요합니다.');
      if (row.route==='urgent' && (row.newsAt!=null ? !(time(row.quoteAt)>time(row.newsAt) &&
          time(row.quoteAt)-time(row.newsAt)<=5400000) : row.trigger!=='price')) throw Error('긴급 근거와 시세 시각을 확인하세요.');
      if (policy!==krxReviewPolicy) throw Error('비중 변경을 표시하려면 최신 한국장 점검으로 다시 검증하세요.');
      validateTradeCase(row);
      if (row.route==='debate' && !hasKrxJury(row,action)) {
        throw Error('일반 비중 변경에는 점검 시세 근거 ID를 인용한 같은 방향의 독립 배심 2표가 필요합니다.');
      }
    }
    if (target>0) {
      holdings++;
      invested+=target;
      const sector=sectorKey(row.sector);
      sectors.set(sector,(sectors.get(sector)||0)+target);
    }
  }
  if (changed && (rows.some(r=>r.currentBps==null) || rows.some(r=>(r.targetBps??r.currentBps)>3000) ||
      holdings>10 || invested>8000 || [...sectors].some(([sector,bps])=>!sector || bps>3000))) {
    throw Error('전체 비중·업종 확인 필요 (보유 최대 10개, 종목·업종 30%, 현금 최소 20%)');
  }
}
