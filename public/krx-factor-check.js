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
import {benjaminiHochberg,normalCdf} from './krx-quant-stats.js';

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
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const sd=a=>{if(a.length<2)return null;const m=mean(a);return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1));};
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

function factorValues(sessions,i,symbol){
  const closes=[];
  for(let k=i-LOOKBACK+1;k<=i;k++){
    const q=sessions[k]?.quotes?.[symbol];
    if(!okPrice(q?.signalClose))return null;
    closes.push(q.signalClose);
  }
  const last=closes.at(-1),tail=closes.slice(-21);
  const moves=tail.slice(1).map((c,j)=>c/tail[j]-1),m=mean(moves);
  const vol=Math.sqrt(mean(moves.map(r=>(r-m)**2))*252);
  return {momentum63:last/closes[0]-1,reversal5:-(last/closes.at(-6)-1),lowVol20:-vol,trend20:last/mean(closes.slice(-20))-1};
}

function forwardReturn(sessions,start,h,symbol){
  const end=start+h-1;
  if(end>=sessions.length)return {pending:true};
  for(let k=start;k<=end;k++){
    const row=sessions[k],q=row.quotes?.[symbol];
    if(!Object.hasOwn(row.universe||{},symbol)||!q||q.halted||q.corporateAction)return {missing:true};
  }
  const entry=sessions[start].quotes[symbol].open,exit=sessions[end].quotes[symbol].close;
  if(!okPrice(entry)||!okPrice(exit))return {missing:true};
  return {r:exit/entry-1};
}

// Ties are ordered by symbol so the result never depends on input key order.
function quantileMeans(scores,returns,count,symbols){
  const order=scores.map((s,i)=>[s,i]).sort((a,b)=>a[0]-b[0]||(symbols[a[1]]<symbols[b[1]]?-1:symbols[a[1]]>symbols[b[1]]?1:0));
  const buckets=Array.from({length:count},()=>[]),members=Array.from({length:count},()=>[]);
  order.forEach(([,i],rank)=>{const b=Math.min(count-1,Math.floor(rank*count/order.length));buckets[b].push(returns[i]);members[b].push(i);});
  return {means:buckets.map(b=>mean(b)),members};
}

function summarize(rows,h,stepSessions){
  const ics=rows.map(r=>r.ic).filter(x=>x!==null);
  const n=ics.length,m=mean(ics),s=sd(ics);
  // Weekly snapshots with an h-session horizon overlap when h > step; shrink t accordingly.
  const overlap=Math.max(1,h/stepSessions);
  const t=n>=3&&s>0?m/s*Math.sqrt(n)/Math.sqrt(overlap):null;
  const spreads=rows.map(r=>r.spread).filter(x=>x!==null);
  const qm=Array.from({length:FACTOR_QUANTILES},(_,b)=>mean(rows.map(r=>r.quantiles?.[b]).filter(x=>typeof x==='number')));
  const turnover=rows.map(r=>r.topTurnover).filter(x=>x!==null);
  return {observed:n,scheduled:rows.length,pending:rows.filter(r=>r.pending).length,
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
        const outcomes=scored.map(x=>forwardReturn(sessions,i,h,x.symbol));
        const row={signalDate:signal.date,entryDate:sessions[i].date,eligible:eligible.length,scored:scored.length,
          observed:0,ic:null,spread:null,quantiles:null,topTurnover:null,pending:false,reasons:[]};
        if(outcomes.some(o=>o.pending)){row.pending=true;row.reasons.push('horizon-not-elapsed');return row;}
        const keep=outcomes.map((o,k)=>o.missing?null:k).filter(k=>k!==null);
        row.observed=keep.length;
        if(scored.length<FACTOR_QUANTILES*2)row.reasons.push('small-cohort');
        if(eligible.length&&scored.length/eligible.length<0.9)row.reasons.push('signal-coverage');
        if(scored.length&&keep.length/scored.length<0.9)row.reasons.push('outcome-coverage');
        if(row.reasons.length)return row;
        const s=keep.map(k=>scored[k].score),r=keep.map(k=>outcomes[k].r);
        row.ic=spearman(s,r);
        const {means,members}=quantileMeans(s,r,FACTOR_QUANTILES,keep.map(k=>scored[k].symbol));
        row.quantiles=means;
        row.spread=means.at(-1)!==null&&means[0]!==null?means.at(-1)-means[0]:null;
        const top=new Set(members.at(-1).map(k=>scored[keep[k]].symbol));
        if(previousTop&&top.size)row.topTurnover=[...top].filter(x=>!previousTop.has(x)).length/top.size;
        previousTop=top;
        return row;
      });
      // Split only snapshots whose horizon has elapsed, so pending weeks don't hollow out the confirmation half.
      const done=rows.filter(r=>!r.pending),half=Math.floor(done.length/2);
      results[factor][h]={all:summarize(rows,h,step),discovery:summarize(done.slice(0,half),h,step),
        confirmation:summarize(done.slice(half),h,step),rows};
    }
  }
  // Multiple-testing control across every factor x horizon tried.
  const tests=[];
  for(const f of Object.keys(results))for(const h of FACTOR_HORIZONS){
    const c=results[f][h].confirmation;
    tests.push([f,h,c.tStat===null?null:2*(1-normalCdf(Math.abs(c.tStat)))]);
  }
  const q=benjaminiHochberg(tests.map(t=>t[2]));
  const roundTripBps=2*(feeBps+slippageBps);
  tests.forEach(([f,h,p],k)=>{
    const entry=results[f][h],d=entry.discovery,c=entry.confirmation;
    const reasons=[];
    if(d.observed<4||c.observed<4)reasons.push('few-snapshots');
    let verdict='insufficient';
    if(!reasons.length){
      const sameSign=Math.sign(d.icMean)===Math.sign(c.icMean)&&c.icMean!==0;
      verdict=sameSign&&Math.abs(c.tStat)>=2&&q[k]!==null&&q[k]<0.1?'consistent':'not-confirmed';
    }
    // Spread minus a full round trip of fee+slippage (sell tax excluded here, shown separately).
    const netSpread=c.spreadMean===null?null:c.spreadMean-roundTripBps/10000;
    Object.assign(entry,{direction:Math.sign(c.icMean??0),pValue:p,qValue:q[k],verdict,reasons,netSpreadAfterCosts:netSpread});
  });
  return {kind:'factor-check',horizons:FACTOR_HORIZONS,quantiles:FACTOR_QUANTILES,
    snapshots:weekStarts.length,stepSessions:step,roundTripBps,factors:results,
    notes:['팩터 값은 신호일 종가까지, 수익률은 다음 거래일 시가부터 계산합니다.',
      '앞 절반(탐색)과 뒤 절반(확인)을 나눠 확인 구간에서만 판정합니다.',
      '겹치는 기간의 t값은 겹침 비율만큼 줄였고, 여러 팩터·기간을 함께 시험한 만큼 BH 보정을 적용했습니다.',
      '분위 수익률은 거래비용·세금 전 동일가중 평균이며 계좌 수익률이 아닙니다.']};
}

