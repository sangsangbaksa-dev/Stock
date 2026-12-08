// 모델 학습 기준일 전후의 판정 성과 비교(알파 감쇠).
// 출발점: Benhenda(2026) Look-Ahead-Bench arXiv:2601.13770, Li 외(2026) arXiv:2605.24564.
// 모델이 학습 기간의 실제 결과를 기억하면 과거 재생에서는 성과가 좋고 기준일 이후에는 사라진다.
// 과거 재생 성과를 근거로 쓰기 전에, 기준일 이후 구간에서도 같은 크기의 우위가 남는지 확인한다.

const finite=value=>typeof value==='number'&&Number.isFinite(value);
const isDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value);

function stats(values) {
  const n=values.length;
  if (!n) return {n:0,meanBps:null,se:null};
  const mean=values.reduce((a,b)=>a+b,0)/n;
  const variance=n>1?values.reduce((a,b)=>a+(b-mean)**2,0)/(n-1):null;
  return {n,meanBps:mean,se:variance===null?null:Math.sqrt(variance/n)};
}
const round=x=>x===null?null:Math.round(x*100)/100;

// kr:audit 출력(rounds[].rows[])에서 채점된 변경·유지 판정을 읽는다.
export function auditSamples(audit,basis='nextSessionOpen') {
  if (!Array.isArray(audit?.rounds)) throw Error('npm run kr:audit 결과 JSON이 필요합니다.');
  if (!['nextSessionOpen','afterDecision'].includes(basis)) throw Error('기준은 nextSessionOpen 또는 afterDecision입니다.');
  const out=[];
  for (const round of audit.rounds) for (const row of round.rows??[]) {
    const s=row?.[basis];
    if (s?.state!=='scored'||!finite(s.netBps)||!isDate(s.entryDay)) continue;
    out.push({symbol:row.symbol,decision:row.decision,entryDay:s.entryDay,netBps:s.netBps});
  }
  return out;
}

export function alphaDecay(samples,{cutoff,minEach=20}={}) {
  if (!isDate(cutoff)) throw Error('모델 학습 기준일(YYYY-MM-DD)을 입력하세요.');
  if (!Array.isArray(samples)) throw Error('표본 목록이 필요합니다.');
  // 진입일이 기준일 이후여도 평가 기간이 겹칠 수 있으므로 진입일만 기준으로 나누고 그 한계를 표시한다.
  const before=stats(samples.filter(s=>s.entryDay<=cutoff).map(s=>s.netBps));
  const after=stats(samples.filter(s=>s.entryDay>cutoff).map(s=>s.netBps));
  const result={cutoff,before:{n:before.n,meanBps:round(before.meanBps)},after:{n:after.n,meanBps:round(after.meanBps)}};
  if (before.n<minEach||after.n<minEach||before.se===null||after.se===null)
    return {...result,verdict:'insufficient',reason:`기준일 전후 각각 ${minEach}건 이상 채점된 판정이 필요합니다.`};
  const decay=after.meanBps-before.meanBps;
  const se=Math.sqrt(before.se**2+after.se**2);
  const z=se>0?decay/se:null;
  const suspect=before.meanBps>0&&decay<0&&(z!==null&&z<=-2);
  return {...result,decayBps:round(decay),z:round(z),
    verdict:suspect?'memorization-suspect':after.meanBps>0?'edge-persists':'no-forward-edge',
    reason:suspect?'기준일 이전 성과가 이후보다 유의하게 높습니다. 과거 재생 성과를 근거로 쓰지 마세요.':
      after.meanBps>0?'기준일 이후에도 비용 차감 후 평균이 양수입니다. 유의성과 표본 수를 함께 보세요.':
        '기준일 이후 비용 차감 후 평균이 0 이하입니다. 과거 재생 성과만으로 전략을 채택하지 마세요.',
    note:'진입일 기준 분할입니다. 모델 공급자가 밝힌 학습 기준일이 실제 자료 범위와 다를 수 있습니다.'};
}
