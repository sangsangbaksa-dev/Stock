// Alphalens-style factor check for the KRX paper research lab.
// Concepts (forward-return horizons, rank IC, quantile mean returns, top-minus-
// bottom spread, factor turnover) follow alphalens-reloaded (Apache-2.0,
// stefan-jansen/alphalens-reloaded); the implementation is independent.
// Observational only: nothing here feeds selection, weights or orders.
//
// Timing: a factor is frozen at the signal session's close. The forward return
// is the next session's unadjusted open to the close h sessions later, so it
// is a price a paper order could have used. A halt, corporate action, missing
// quote or roster exit inside the window makes that name's outcome missing;
// it is counted, never filled with 0%.
import {usableKrxOpen} from './krx-paper-execution.js';
import {benjaminiHochberg,studentTCdf,centered,centeredSd} from './krx-quant-stats.js';

export const FACTOR_HORIZONS=Object.freeze([1,5,20]);
export const FACTOR_QUANTILES=5;
const LOOKBACK=63;
export const FACTORS=Object.freeze({
  momentum63:{label:'63일 모멘텀',note:'현재 실험실의 선별 점수'},
  reversal5:{label:'5일 반전',note:'최근 5일 하락이 클수록 높음'},
  lowVol20:{label:'20일 저변동성',note:'변동성이 낮을수록 높음'},
  trend20:{label:'20일 평균 이격',note:'종가가 20일 평균보다 높을수록 높음'},
});

const okPrice=x=>typeof x==='number'&&Number.isFinite(x)&&x>0;
const mean=a=>a.length?centered(a).average:null;
const sd=a=>a.length<2?null:centeredSd(centered(a));
const weekId=s=>{const t=Date.parse(s+'T00:00:00Z'),dow=new Date(t).getUTCDay();return t-(dow+6)%7*86400000;};

function ranks(values){
  const order=values.map((v,i)=>[v,i]).sort((a,b)=>a[0]-b[0]),out=new Array(values.length);
  for(let i=0;i<order.length;){
    let j=i+1;while(j<order.length&&order[j][0]===order[i][0])j++;
    for(let k=i;k<j;k++)out[order[k][1]]=(i+j-1)/2;
    i=j;
  }
  return out;
}
export function spearman(x,y){
  if(x.length<3||x.length!==y.length)return null;
  const a=ranks(x),b=ranks(y),ma=mean(a),mb=mean(b);
  let xy=0,xx=0,yy=0;
  for(let i=0;i<a.length;i++){xy+=(a[i]-ma)*(b[i]-mb);xx+=(a[i]-ma)**2;yy+=(b[i]-mb)**2;}
  return xx&&yy?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null;
}

// A historical row must actually identify the security and show a usable
// adjusted close, not just a quote in an otherwise missing roster. Historical
// excluded members still have evidence. Prior adjusted corporate-action
// prices are allowed by the input contract; the signal day itself may not
// have an action or halt.
export function researchSignalCloses(sessions,i,symbol){
  const closes=[];
  for(let k=i-LOOKBACK+1;k<=i;k++){
    const row=sessions[k],q=row?.quotes?.[symbol];
    if(!Object.hasOwn(row?.universe||{},symbol)||!okPrice(q?.signalClose)||q.halted!==false||typeof q.corporateAction!=='boolean'||(k===i&&q.corporateAction))return null;
    closes.push(q.signalClose);
  }
  return closes;
}
function factorValues(sessions,i,symbol){
  const closes=researchSignalCloses(sessions,i,symbol);
  if(!closes)return null;
  const last=closes.at(-1),tail=closes.slice(-21);
  const moves=tail.slice(1).map((c,j)=>c/tail[j]-1),sample=centered(moves),s=centeredSd(sample);
  const vol=s*Math.sqrt((moves.length-1)/moves.length*252);
  return {momentum63:last/closes[0]-1,reversal5:-(last/closes.at(-6)-1),lowVol20:-vol,trend20:last/mean(closes.slice(-20))-1};
}

function forwardReturn(sessions,start,h,symbol){
  const end=start+h-1;
  if(end>=sessions.length)return {pending:true};
  for(let k=start;k<=end;k++){
    const row=sessions[k],q=row.quotes?.[symbol];
    if(!Object.hasOwn(row.universe||{},symbol)||!q||q.halted||q.corporateAction||!okPrice(q.close))return {missing:true};
  }
  const entry=sessions[start].quotes[symbol].open,exit=sessions[end].quotes[symbol].close;
  if(!usableKrxOpen(sessions[start].quotes[symbol])||!okPrice(exit))return {missing:true};
  return {r:exit/entry-1};
}

// Freeze all five equally sized groups at the signal close. A future missing
// outcome must never promote someone from another group.
function quantileMembers(scored){
  const order=scored.map((_,i)=>i).sort((i,j)=>scored[i].score-scored[j].score||
    (scored[i].symbol<scored[j].symbol?-1:scored[i].symbol>scored[j].symbol?1:0));
  // A ticker-code tie-break is not an observed factor distinction. If equal
  // scores straddle a quantile boundary, no defensible frozen bucket exists.
  const bucket=rank=>Math.floor(rank*FACTOR_QUANTILES/order.length);
  for(let rank=1;rank<order.length;rank++){
    if(bucket(rank)!==bucket(rank-1)&&scored[order[rank]].score===scored[order[rank-1]].score)return null;
  }
  const groups=Array.from({length:FACTOR_QUANTILES},()=>[]);
  order.forEach((i,rank)=>groups[bucket(rank)].push(i));
  return groups;
}

function summarize(rows,h,stepSessions){
  const ics=rows.map(r=>r.ic).filter(x=>x!==null);
  const n=ics.length,m=mean(ics),s=sd(ics);
  // Weekly snapshots with an h-session horizon overlap when h > step; shrink t accordingly.
  const overlap=Math.max(1,h/stepSessions);
  const t=n>=3&&s>0?m/s*Math.sqrt(n)/Math.sqrt(overlap):null;
  const spreads=rows.map(r=>r.spread).filter(x=>x!==null);
  // Compare buckets on identical signal dates. Separate date samples can
  // turn market-wide moves into a spurious factor ranking.
  const matched=rows.filter(r=>r.quantiles?.length===FACTOR_QUANTILES&&r.quantiles.every(Number.isFinite));
  const qm=Array.from({length:FACTOR_QUANTILES},(_,b)=>mean(matched.map(r=>r.quantiles[b])));
  const turnover=rows.map(r=>r.topTurnover).filter(x=>x!==null);
  const resolved=rows.filter(r=>!r.pending);
  const coverage=Array.from({length:FACTOR_QUANTILES},(_,b)=>resolved.reduce((a,r)=>{
    const q=r.quantileCoverage?.[b];
    return q?{expected:a.expected+q.expected,observed:a.observed+q.observed}:a;
  },{expected:0,observed:0}));
  return {observed:n,effective:n/overlap,scheduled:rows.length,pending:rows.length-resolved.length,quantileCoverage:coverage,
    completeSpreadSnapshots:spreads.length,completeQuantileSnapshots:matched.length,
    incompleteSignalSnapshots:resolved.filter(r=>r.scored<r.eligible).length,
    incompleteOutcomeSnapshots:resolved.filter(r=>r.observed<r.scored).length,
    tiedQuantileSnapshots:resolved.filter(r=>r.reasons.includes('tied-quantile-boundary')).length,
    icMean:m,icStd:s,icir:s>0?m/s:null,tStat:t,hitRate:n?ics.filter(x=>x>0).length/n:null,
    spreadMean:mean(spreads),quantileMeans:qm,
    monotonic:qm.every(x=>x!==null)?spearman(qm.map((_,i)=>i),qm):null,
    topTurnover:mean(turnover)};
}

// `config` is the validated research input (sessions, cutoff, costs).
export function krxFactorCheck(config){
  const {sessions,cutoff,feeBps,slippageBps}=config;
  const weekStarts=[];let last=null;
  for(let i=cutoff;i<sessions.length;i++){const w=weekId(sessions[i].date);if(w!==last){last=w;weekStarts.push(i);}}
  const step=weekStarts.length>1?(weekStarts.at(-1)-weekStarts[0])/(weekStarts.length-1):5;
  const results={};
  for(const factor of Object.keys(FACTORS)){
    results[factor]={};
    for(const h of FACTOR_HORIZONS){
      let previousTop=null;
      const rows=weekStarts.map(i=>{
        const signal=sessions[i-1],eligible=Object.entries(signal.universe).filter(([,u])=>u.state==='eligible');
        const scored=[];
        for(const [symbol] of eligible){
          const q=signal.quotes[symbol];
          if(!q||q.halted||q.corporateAction)continue;
          const v=factorValues(sessions,i-1,symbol);
          if(v)scored.push({symbol,score:v[factor]});
        }
        const end=i+h-1;
        const row={signalDate:signal.date,entryDate:sessions[i].date,exitDate:sessions[end]?.date??null,
          eligible:eligible.length,scored:scored.length,observed:0,ic:null,spread:null,quantiles:null,
          quantileCoverage:null,topTurnover:null,pending:end>=sessions.length,reasons:[]};
        if(scored.length<FACTOR_QUANTILES*2)row.reasons.push('small-cohort');
        if(eligible.length&&scored.length/eligible.length<0.9)row.reasons.push('signal-coverage');
        const signalValid=!row.reasons.length;
        const groups=signalValid?quantileMembers(scored):null;
        if(signalValid&&!groups)row.reasons.push('tied-quantile-boundary');
        if(groups){
          const top=new Set(groups.at(-1).map(k=>scored[k].symbol));
          if(previousTop&&top.size)row.topTurnover=[...top].filter(x=>!previousTop.has(x)).length/top.size;
          previousTop=top;
        }else previousTop=null; // Do not bridge an unmeasurable scheduled signal.
        if(row.pending){row.reasons.push('horizon-not-elapsed');return row;}
        const outcomes=scored.map(x=>forwardReturn(sessions,i,h,x.symbol));
        const keep=outcomes.map((o,k)=>o.missing?null:k).filter(k=>k!==null);
        row.observed=keep.length;
        if(groups)row.quantileCoverage=groups.map(g=>({expected:g.length,observed:g.filter(k=>!outcomes[k].missing).length}));
        if(scored.length&&keep.length/scored.length<0.9)row.reasons.push('outcome-coverage');
        if(!signalValid||row.reasons.includes('outcome-coverage'))return row;
        // Rank IC is a matched-pair diagnostic. Bucket returns, unlike IC, are
        // emitted only for completely observed frozen buckets.
        row.ic=spearman(keep.map(k=>scored[k].score),keep.map(k=>outcomes[k].r));
        if(!groups)return row;
        row.quantiles=groups.map((g,b)=>row.quantileCoverage[b].observed===g.length?mean(g.map(k=>outcomes[k].r)):null);
        row.spread=row.quantiles.at(-1)!==null&&row.quantiles[0]!==null?row.quantiles.at(-1)-row.quantiles[0]:null;
        if(row.quantileCoverage.some(q=>q.observed<q.expected))row.reasons.push('incomplete-quantile');
        return row;
      });
      const done=rows.filter(r=>!r.pending),half=Math.floor(done.length/2);
      const confirm=done.slice(half),boundary=confirm[0]?.signalDate??null;
      // Even equal dates share a price observation; require an earlier exit.
      const discovery=done.slice(0,half).filter(r=>r.exitDate<boundary);
      results[factor][h]={all:summarize(rows,h,step),discovery:summarize(discovery,h,step),
        confirmation:summarize(confirm,h,step),split:{firstConfirmationSignal:boundary,
          lastDiscoveryExit:discovery.at(-1)?.exitDate??null,excludedOverlapping:half-discovery.length},rows};
    }
  }
  // Multiple-testing control across every factor x horizon tried.
  const tests=[];
  for(const f of Object.keys(results))for(const h of FACTOR_HORIZONS){
    const {discovery:d,confirmation:c}=results[f][h];
    const incomplete=d.incompleteSignalSnapshots||d.incompleteOutcomeSnapshots||c.incompleteSignalSnapshots||c.incompleteOutcomeSnapshots;
    // 확인 회차가 몇 번뿐이면 정규분포 p값은 지나치게 작다. 겹친 기간을 뺀 회차 수의 t분포를 쓴다.
    tests.push([f,h,incomplete||c.tStat===null?null:c.effective>1?2*(1-studentTCdf(Math.abs(c.tStat),c.effective-1)):1]);
  }
  // Missing evidence is not a smaller family. Retain every prespecified
  // hypothesis with a conservative p=1 contribution, without pretending
  // an unmeasured cell has an observed p or q.
  const q=benjaminiHochberg(tests.map(t=>t[2]??1));
  const roundTripBps=2*(feeBps+slippageBps);
  tests.forEach(([f,h,p],k)=>{
    const entry=results[f][h],d=entry.discovery,c=entry.confirmation;
    const reasons=[];
    if(d.observed<4||c.observed<4)reasons.push('few-snapshots');
    if(d.incompleteSignalSnapshots||d.incompleteOutcomeSnapshots||c.incompleteSignalSnapshots||c.incompleteOutcomeSnapshots)reasons.push('incomplete-frozen-cohort');
    if(c.observed>=4&&c.icStd===0)reasons.push('constant-confirmation-ic');
    let verdict='insufficient';
    if(!reasons.length){
      const sameSign=Math.sign(d.icMean)===Math.sign(c.icMean)&&c.icMean!==0;
      verdict=sameSign&&Math.abs(c.tStat)>=2&&q[k]!==null&&q[k]<0.1?'consistent':'not-confirmed';
    }
    // Both legs trade, so the spread pays a round trip of fee+slippage twice (sell tax excluded here).
    const netSpread=c.spreadMean===null?null:c.spreadMean-2*roundTripBps/10000;
    Object.assign(entry,{direction:Math.sign(c.icMean??0),pValue:p,qValue:p===null?null:q[k],verdict,reasons,netSpreadAfterCosts:netSpread});
  });
  return {kind:'factor-check',horizons:FACTOR_HORIZONS,quantiles:FACTOR_QUANTILES,
    snapshots:weekStarts.length,stepSessions:step,roundTripBps,factors:results,
    notes:['팩터 값은 신호일 종가까지, 수익률은 다음 거래일 시가부터 계산합니다.',
      '탐색 수익률 기간이 확인 구간의 첫 신호일과 겹치면 탐색에서 제외합니다.',
      '분위는 신호일에 고정합니다. 미래 수익이 누락된 분위는 계산하지 않으며 종목을 채워 넣지 않습니다.',
      '다섯 분위의 평균 비교는 모두 확인된 같은 회차만, Q5−Q1은 상·하위 두 분위가 확인된 회차만 사용합니다.',
      '불완전한 종목 결과의 순위 IC는 참고용 계산입니다. 탐색·확인 구간의 종료된 고정 종목군에 누락이 하나라도 있으면 p·q 및 재현 판정을 보류합니다.',
      '구간 내부의 기간 중첩과 미측정 시험까지 포함한 12개 전체 다중검정을 근사 보정했습니다. 탐색적 진단일 뿐, 독립 표본이나 예측력 검증이 아닙니다.',
      '분위 수익률은 거래비용·세금 전 동일가중 평균이며 계좌 수익률이 아닙니다.']};
}

