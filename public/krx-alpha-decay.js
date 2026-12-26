// 모델 학습 기준일 전후의 판정 성과 비교(알파 감쇠).
// 출발점: Benhenda(2026) Look-Ahead-Bench arXiv:2601.13770, Li 외(2026) arXiv:2605.24564.
// 모델이 학습 기간의 실제 결과를 기억하면 과거 재생에서는 성과가 좋고 기준일 이후에는 사라진다.
// 과거 재생 성과를 근거로 쓰기 전에, 기준일 이후 구간에서도 같은 크기의 우위가 남는지 확인한다.

import {normaliseAuditDecisions,hasAuditEconomics} from './krx-three-strike.js';
import {krxSymbol} from './krx-result.js';
import {centered,centeredSd} from './krx-quant-stats.js';
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const isDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;

function stats(values) {
  const n=values.length;
  if (!n) return {n:0,meanBps:null,se:null};
  const sample=centered(values),s=centeredSd(sample);
  return {n,meanBps:sample.average,se:s===null?null:s/Math.sqrt(n)};
}
const round=x=>x===null?null:Math.round(x*100)/100;

// kr:audit 출력(rounds[].rows[])에서 채점된 변경·유지 판정을 읽는다.
export function auditSamples(audit,basis='nextSessionOpen') {
  if (!Array.isArray(audit?.rounds)) throw Error('npm run kr:audit 결과 JSON이 필요합니다.');
  if (!['nextSessionOpen','afterDecision'].includes(basis)) throw Error('기준은 nextSessionOpen 또는 afterDecision입니다.');
  const legacy=[],rounds=[];
  for(const round of audit.rounds){
    if(!Array.isArray(round?.rows))throw Error('감사 판정 목록을 확인하세요.');
    const rows=[];
    for(const row of round.rows){
      const s=row?.[basis];
      if(!s){if(row&&hasAuditEconomics(row,{}))rows.push(row);continue;}
      if(s.state==='scored'&&(s.exitDay==null||round.checkedAt==null)){
        if(Object.hasOwn(round,'recordedAt')||hasAuditEconomics(row,s))throw Error('감사 판정의 날짜 또는 같은 판단의 근거가 충돌합니다. 감사 파일을 다시 확인하세요.');
        // Older reports may have entry-only evidence. It is descriptive,
        // not an independent inference unit, and cannot be given a made-up exit.
        if(krxSymbol(row.symbol)&&['change','hold','skip'].includes(row.decision)&&isDate(s.entryDay)&&finite(s.netBps))
          legacy.push({symbol:row.symbol,decision:row.decision,entryDay:s.entryDay,netBps:s.netBps,unverifiedWindow:true});
        else legacy.push({unverifiedWindow:true});
        continue;
      }
      if(round.checkedAt!=null||s.state==='scored'||s.code==='conflicting-decision-records')rows.push(row);
    }
    if(rows.length)rounds.push({...round,rows});
  }
  const validated=normaliseAuditDecisions(rounds,{basis,evidenceAsOf:audit.evidenceAsOf});
  if(validated.invalid||validated.conflicts)throw Error('감사 판정의 날짜 또는 같은 판단의 근거가 충돌합니다. 감사 파일을 다시 확인하세요.');
  return [...validated.list,...legacy,...validated.unresolved.map(r=>({unresolvedOutcome:true,reason:r.reason,checkedAt:r.checkedAt,symbol:r.symbol}))];
}

// Overlapping holding windows share market outcomes. Merge transitive
// overlaps and give each distinct window equal weight for inference.
function blockMeans(rows){
  const blocks=[];
  for(const s of rows.slice().sort((a,b)=>a.entryDay.localeCompare(b.entryDay)||a.exitDay.localeCompare(b.exitDay))){
    const last=blocks.at(-1);
    if(last&&s.entryDay<=last.end){last.end=s.exitDay>last.end?s.exitDay:last.end;last.offset+=s.netBps-last.anchor;last.n++;}
    else blocks.push({end:s.exitDay,anchor:s.netBps,offset:0,n:1});
  }
  return blocks.map(b=>b.anchor+b.offset/b.n);
}
export function alphaDecay(samples,{cutoff,minEach=20}={}) {
  if (!isDate(cutoff)) throw Error('모델 학습 기준일(YYYY-MM-DD)을 입력하세요.');
  if (!Array.isArray(samples)) throw Error('표본 목록이 필요합니다.');
  if(!Number.isSafeInteger(minEach)||minEach<2)throw Error('기준일 전후 독립 기간 수는 2 이상의 정수여야 합니다.');
  let crossing=0,unverified=0,unverifiedEconomics=0,unresolvedOutcomes=0;
  const lists={before:[],after:[]},known={before:[],after:[]};
  for(const s of samples){
    if(s?.unresolvedOutcome===true){unresolvedOutcomes++;continue;}
    if(!isDate(s?.entryDay)||!finite(s.netBps)){unverified++;continue;}
    const period=s.entryDay<=cutoff?'before':'after';
    if(!s.unverifiedWindow&&isDate(s.exitDay)&&s.exitDay>=s.entryDay){
      if(period==='before'&&s.exitDay>cutoff){crossing++;continue;}
      known[period].push(s);
    }else unverified++;
    if(s.unverifiedEconomics)unverifiedEconomics++;
    lists[period].push(s.netBps);
  }
  const before=stats(blockMeans(known.before)),after=stats(blockMeans(known.after));
  const descBefore=stats(lists.before),descAfter=stats(lists.after);
  const result={cutoff,before:{n:descBefore.n,meanBps:round(descBefore.meanBps),windows:before.n,windowMeanBps:round(before.meanBps)},
    after:{n:descAfter.n,meanBps:round(descAfter.meanBps),windows:after.n,windowMeanBps:round(after.meanBps)},crossingExcluded:crossing,unverifiedWindows:unverified,unverifiedEconomics,unresolvedOutcomes};
  const note='기준일을 가로지르는 평가는 제외하고, 겹치거나 이어서 겹치는 기간은 한 묶음으로 계산합니다. 다른 기간도 독립이라고 입증된 것은 아니며 공급자가 밝힌 학습 범위와 실제 자료 범위가 다를 수 있습니다.';
  if(unresolvedOutcomes||unverified||unverifiedEconomics||before.n<minEach||after.n<minEach||before.se===null||after.se===null)
    return {...result,verdict:'insufficient',reason:unresolvedOutcomes?'저장된 판단 '+unresolvedOutcomes+'건의 결과 근거가 누락되어 관측 평균만 표시하고 추론을 보류합니다.':unverified?'평가 종료일이나 날짜 근거를 확인하지 못한 표본이 있어 추론을 보류합니다.':unverifiedEconomics?'시세·비용을 다시 계산할 수 없는 과거 표본이 있어 평균은 참고값으로만 표시하고 추론을 보류합니다.':`기준일 전후 각각 겹치지 않는 평가 기간 ${minEach}개 이상이 필요합니다.`,note};
  const decay=after.meanBps-before.meanBps;
  const se=Math.sqrt(before.se**2+after.se**2);
  const estimate=se>0?decay/se:null,z=finite(estimate)?estimate:null;
  if(z===null)return {...result,decayBps:round(decay),z:null,verdict:'insufficient',reason:'기간별 분산을 추정할 수 없어 비교 추론을 보류합니다.',note};
  const suspect=before.meanBps>0&&decay<0&&z<=-2;
  return {...result,decayBps:round(decay),z:round(z),
    verdict:suspect?'memorization-suspect':after.meanBps>0?'edge-persists':'no-forward-edge',
    reason:suspect?'겹치는 기간을 묶어 비교해도 기준일 이전 성과가 이후보다 높습니다. 기억 효과가 의심되지만 증명은 아닙니다.':after.meanBps>0?'기준일 이후 기간별 비용 차감 평균도 양수입니다. 수익성 증명은 아닙니다.':'기준일 이후 기간별 비용 차감 평균이 0 이하입니다. 과거 재생 성과만으로 전략을 채택하지 마세요.',note};
}
