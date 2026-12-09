// Korean cash-equity research only. No network, model calls, order or allocation code.
import {packKrxResearch} from '../public/krx-research.js';
import {krxSymbol} from '../public/krx-result.js';

const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const assumptions=Object.freeze({lowToHigh:.05,highToLow:.15,shockIfLow:.10,shockIfHigh:.65});
const {lowToHigh,highToLow,shockIfLow,shockIfHigh}=assumptions;
const stationary=lowToHigh/(lowToHigh+highToLow);
const advance=q=>lowToHigh*(1-q)+(1-highToLow)*q;
const emission=q=>shockIfLow*(1-q)+shockIfHigh*q;
const update=(q,event)=>{
  const high=event?shockIfHigh:1-shockIfHigh,low=event?shockIfLow:1-shockIfLow;
  return q*high/(q*high+(1-q)*low);
};

export function studyKrxRegime(input,symbol,{asOf=Date.now()}={}){
  if(!krxSymbol(symbol)||!Number.isFinite(asOf))throw Error('종목코드와 관측시각을 확인하세요.');
  const packet=packKrxResearch(input,{asOf});
  const id=packet.symbols.indexOf(symbol);
  if(id<0)throw Error('입력 자료에 없는 종목코드입니다.');
  const rows=packet.days.map(([date,universe,bars])=>{
    const row=universe.find(r=>r[0]===id),quote=bars.find(q=>q[0]===id);
    const confirmed=Date.parse(date+'T'+packet.calendar[date].close+':00+09:00')<=asOf;
    return {date,confirmed,price:confirmed&&row?.[2]===1&&quote?.[5]===0&&quote[3]>0?quote[3]:null};
  });
  const cut=rows.findIndex(x=>x.date===packet.holdoutStart);
  if(cut<1||!rows[cut-1].confirmed)throw Error('학습 종료 시점의 마감된 자료가 필요합니다.');
  const moves=rows.map((r,i)=>i>0&&r.price!==null&&rows[i-1].price!==null?Math.abs(Math.log(r.price/rows[i-1].price))*10000:null);
  const training=moves.slice(Math.max(1,cut-252),cut).filter(x=>x!==null).sort((a,b)=>a-b);
  const q75=training.length?training[Math.ceil(training.length*.75)-1]:null;
  const trainPositive=training.filter(x=>x>q75).length;
  const meta={schema:'krx-regime-study-v1',mode:'research-only',market:'KRX',symbol,inputKind:packet.inputKind,
    source:packet.source,asOf:new Date(asOf).toISOString(),holdoutStart:packet.holdoutStart,trainEnd:rows[cut-1].date,
    target:'다음 거래일 조정 종가 절대 로그변동폭이 학습 구간 75% 기준을 초과하는 사건. 상승·수익 확률이 아님.',
    training:{valid:training.length,above:trainPositive,shockThresholdBps:q75,quantile:.75,maximumSessions:252},
    assumptions:{...assumptions,initialHighStateProbability:stationary,window:5},days:[]};
  if(training.length<40||trainPositive<5||training.length-trainPositive<5)
    return {...meta,status:'insufficient-training',pairedDays:0,metrics:null};
  const baseRate=trainPositive/training.length;
  // In chronological order, predict next shock BEFORE observing it. After any missing
  // session reset the filter and require five new observed returns for every comparator.
  let q=stationary,recent=[];
  const paired=[];
  for(let i=Math.max(1,cut-252);i<rows.length;i++){
    const row=rows[i];if(!row.confirmed)break;
    const event=moves[i]===null?null:Number(moves[i]>q75);
    const prior=advance(q);
    if(i>=cut){
      const forecasts=recent.length===5?{
        noFilter:baseRate,
        rollingGate:(recent.reduce((a,b)=>a+b,0)+1)/7,
        hmmGate:emission(prior),
      }:null;
      const riskFlags=forecasts?{rollingGate:forecasts.rollingGate>baseRate,hmmGate:forecasts.hmmGate>baseRate}:null;
      meta.days.push({date:row.date,informationThrough:rows[i-1].date,forecasts,riskFlags,observedShock:event});
      if(forecasts&&event!==null)paired.push({forecasts,riskFlags,event});
    }
    if(event===null){q=stationary;recent=[];continue;}
    q=update(prior,event);recent=[...recent.slice(-4),event];
  }
  const pairedEvents=paired.reduce((n,r)=>n+r.event,0);
  if(paired.length<20||!pairedEvents||pairedEvents===paired.length)
    return {...meta,status:'insufficient-evaluation',pairedDays:paired.length,pairedEvents,metrics:null};
  const metrics=Object.fromEntries(['noFilter','rollingGate','hmmGate'].map(name=>{
    const flagged=paired.filter(r=>r.riskFlags[name]===true);
    return [name,{brier:mean(paired.map(r=>(r.forecasts[name]-r.event)**2)),flagged:flagged.length,
      flaggedEventRate:flagged.length?mean(flagged.map(r=>r.event)):null}];
  }));
  return {...meta,status:'descriptive-only',pairedDays:paired.length,pairedEvents,metrics};
}
