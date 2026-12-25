// Offline, one-symbol Korean cash-equity research. No network, model, orders, or fills.
// This tests a proxy for magnitude, NOT intraday realized variance or directional accuracy.
import {packKrxResearch} from '../public/krx-research.js';
import {krxSymbol} from '../public/krx-result.js';

const LAGS=Object.freeze([1,5,22]);
const MIN_TRAIN=32,MIN_PAIRED=20,TRAIN_CAP=252,RIDGE=.01;
const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const dot=(x,y)=>x.reduce((s,v,i)=>s+v*y[i],0);
const methods=Object.freeze(['persistence','mean22','harProxy']);

// Solve only a 3x3 symmetric positive definite system: Z'Z/n + RIDGE * identity.
// In particular, constant training features are safe without a pseudoinverse.
function solve(gram,rhs){
  const m=gram.map((row,i)=>[...row,rhs[i]]);
  for(let k=0;k<3;k++){
    let p=k;
    for(let i=k+1;i<3;i++)if(Math.abs(m[i][k])>Math.abs(m[p][k]))p=i;
    [m[k],m[p]]=[m[p],m[k]];
    const pivot=m[k][k];
    if(!Number.isFinite(pivot)||Math.abs(pivot)<1e-12)throw Error('안정적인 계수를 계산할 수 없습니다.');
    for(let j=k;j<=3;j++)m[k][j]/=pivot;
    for(let i=0;i<3;i++)if(i!==k){
      const a=m[i][k];
      for(let j=k;j<=3;j++)m[i][j]-=a*m[k][j];
    }
  }
  return m.map(row=>row[3]);
}

function fit(rows){
  if(rows.length<MIN_TRAIN)return null;
  const center=LAGS.map((_,i)=>mean(rows.map(r=>r.x[i])));
  const scale=LAGS.map((_,i)=>Math.sqrt(mean(rows.map(r=>(r.x[i]-center[i])**2)))||1);
  const intercept=mean(rows.map(r=>r.y));
  const z=rows.map(r=>r.x.map((v,i)=>(v-center[i])/scale[i]));
  const gram=LAGS.map((_,i)=>LAGS.map((__,j)=>mean(z.map(x=>x[i]*x[j]))+(i===j?RIDGE:0)));
  const rhs=LAGS.map((_,i)=>mean(rows.map((r,t)=>z[t][i]*(r.y-intercept))));
  return {center,scale,weights:solve(gram,rhs),intercept};
}
function predict(model,x){
  return Math.max(0,model.intercept+dot(model.weights,x.map((v,i)=>(v-model.center[i])/model.scale[i])));
}
function summary(days){
  const paired=days.filter(d=>d.forecasts!==null&&d.realizedAbsLogMoveBps!==null);
  if(paired.length<MIN_PAIRED)return {status:'insufficient-paired-days',pairedDays:paired.length,byMethod:null};
  const byMethod=Object.fromEntries(methods.map(name=>{
    const e=paired.map(day=>day.forecasts[name]-day.realizedAbsLogMoveBps);
    return [name,{maeBps:mean(e.map(Math.abs)),rmseBps:Math.sqrt(mean(e.map(x=>x*x))),meanErrorBps:mean(e)}];
  }));
  return {status:'descriptive-only',pairedDays:paired.length,byMethod};
}

export function studyKrxVolatility(input,symbol,{asOf=Date.now()}={}){
  if(!krxSymbol(symbol))throw Error('한국 주식 종목코드 한 개를 지정하세요.');
  if(!Number.isFinite(asOf))throw Error('유효한 관측시각이 필요합니다.');
  // Reuse validation (official calendar supplied by the caller, session order, holds,
  // quote limits, no unclosed historical session, input kind) without fetching any data.
  const packet=packKrxResearch(input,{asOf});
  const sid=packet.symbols.indexOf(symbol), cutoff=packet.days.findIndex(([date])=>date===packet.holdoutStart);
  if(sid<0||!packet.days.slice(0,cutoff).some(([date,roster])=>Date.parse(date+'T'+packet.calendar[date].close+':00+09:00')<=asOf&&roster.some(([id])=>id===sid)))
    throw Error('평가 시작 전 종목 목록에서 확인되지 않은 종목코드입니다.');
  const series=packet.days.map(([date,roster,quotes])=>{
    const info=roster.find(([id])=>id===sid),q=quotes.find(([id])=>id===sid);
    // Compact quote: symbol, open, close, adjusted signal close, open volume, flags.
    // Reject both ends of any split/halt/gap. Never stretch one return over missing sessions.
    const confirmed=Date.parse(date+'T'+packet.calendar[date].close+':00+09:00')<=asOf;
    return {date,confirmed,eligible:confirmed&&info?.[2]===1,p:confirmed&&info&&q&&q[5]===0&&Number.isFinite(q[3])&&q[3]>0?q[3]:null};
  });
  // A partially observed training window is not the frozen declared model.
  if(cutoff<1||!series[cutoff-1].confirmed)throw Error('학습 종료 시점의 마감된 자료가 필요합니다.');
  const magnitude=series.map((row,i)=>i&&row.p!==null&&series[i-1].p!==null?
    Math.abs(Math.log(row.p/series[i-1].p))*10000:null);
  const featureAt=i=>{
    if(i<22||!series[i].eligible)return null;
    const window=magnitude.slice(i-21,i+1);
    return window.some(v=>v===null)?null:LAGS.map(lag=>mean(window.slice(-lag)));
  };
  const train=[];
  for(let target=Math.max(1,cutoff-TRAIN_CAP);target<cutoff;target++){
    const x=featureAt(target-1),y=magnitude[target];
    if(x&&y!==null)train.push({x,y});
  }
  const model=fit(train);
  const days=series.slice(cutoff).map((row,j)=>{
    const i=cutoff+j,x=featureAt(i-1);
    const forecasts=model&&x?{persistence:x[0],mean22:x[2],harProxy:predict(model,x)}:null;
    return {date:row.date,asOf:series[i-1].date,forecasts,realizedAbsLogMoveBps:magnitude[i],
      unavailableReason:!row.confirmed?'outcome-not-closed':!model?'insufficient-training':!x?'ineligible-or-missing-input':magnitude[i]===null?'missing-outcome':null};
  });
  return {schema:'krx-volatility-study-v1',market:'KRX',inputKind:packet.inputKind,symbol,
    metric:'absolute-adjusted-close-log-return-bps',riskOnly:true,holdoutStart:packet.holdoutStart,
    training:{through:series[cutoff-1].date,rows:train.length,minRows:MIN_TRAIN,maxTargetSessions:TRAIN_CAP,
      lags:[...LAGS],ridge:RIDGE,frozenModel:model},comparison:summary(days),
    coverage:{requestedDays:days.length,forecastDays:days.filter(d=>d.forecasts!==null).length,
      missingOutcomeDays:days.filter(d=>d.realizedAbsLogMoveBps===null).length},days};
}
