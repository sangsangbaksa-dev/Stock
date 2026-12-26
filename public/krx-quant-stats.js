// Tear-sheet and overfitting checks for the paper research lab.
// Formulas follow the public definitions used by QuantStats (Apache-2.0,
// ranaroussi/quantstats) and the Probabilistic/Deflated Sharpe Ratio of
// Bailey & Lopez de Prado. The code is an independent JavaScript port of the
// formulas, not a copy of either project. Nothing here predicts returns.
// Missing closes are never filled with 0%: a gap ends the return series
// segment and is counted, so a strategy cannot look calmer than it was.

import {normaliseAuditDecisions} from './krx-three-strike.js';

export const QUANT_PERIODS=252;
const EULER=0.5772156649015329;

const finite=x=>typeof x==='number'&&Number.isFinite(x);
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
// Center around the first observation before computing the average deviation.
// This avoids creating a nonzero shape/covariance from a rounded raw sum.
export function centered(a){
  const anchor=a[0],offset=mean(a.map(x=>x-anchor));
  return {average:anchor+offset,deviations:a.map(x=>(x-anchor)-offset)};
}
export function centeredSd(c){
  if(c.deviations.length<2)return null;
  const s=Math.sqrt(c.deviations.reduce((sum,d)=>sum+d*d,0)/(c.deviations.length-1));
  // Apply the same effective zero variance rule to ratios, moments and regression.
  return s<=1e-12*Math.abs(c.average)?0:s;
}
function sd(a){return a.length<2?null:centeredSd(centered(a));}
function moments(a){
  const n=a.length;if(n<3)return {skew:null,kurtosis:null};
  const c=centered(a),s=centeredSd(c);
  if(!(s>0))return {skew:null,kurtosis:null};
  let m2=0,m3=0,m4=0;
  // Normalize to avoid underflow when genuine changes are very small.
  for(const d of c.deviations){const x=d/s;m2+=x*x;m3+=x**3;m4+=x**4;}
  m2/=n;m3/=n;m4/=n;
  return {skew:m3/m2**1.5,kurtosis:m4/m2**2};
}
function quantile(sorted,q){
  if(!sorted.length)return null;
  const pos=(sorted.length-1)*q,lo=Math.floor(pos),hi=Math.ceil(pos);
  return sorted[lo]+(sorted[hi]-sorted[lo])*(pos-lo);
}

// Abramowitz & Stegun 7.1.26; |error| < 1.5e-7, enough for reported probabilities.
export function normalCdf(x){
  if(!finite(x))return x===Infinity?1:x===-Infinity?0:NaN;
  const t=1/(1+0.3275911*Math.abs(x)/Math.SQRT2);
  const y=1-((((1.061405429*t-1.453152027)*t+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-x*x/2);
  return x>=0?(1+y)/2:(1-y)/2;
}
// Acklam's rational approximation of the inverse normal CDF.
export function normalInv(p){
  if(!(p>0&&p<1))return p===0?-Infinity:p===1?Infinity:NaN;
  const a=[-39.6968302866538,220.946098424521,-275.928510446969,138.357751867269,-30.6647980661472,2.50662827745924];
  const b=[-54.4760987982241,161.585836858041,-155.698979859887,66.8013118877197,-13.2806815528857];
  const c=[-0.00778489400243029,-0.322396458041136,-2.40075827716184,-2.54973253934373,4.37466414146497,2.93816398269878];
  const d=[0.00778469570904146,0.32246712907004,2.445134137143,3.75440866190742];
  const lo=0.02425;
  if(p<lo){const q=Math.sqrt(-2*Math.log(p));return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  if(p>1-lo){const q=Math.sqrt(-2*Math.log(1-p));return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  const q=p-0.5,r=q*q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

function logGamma(x){
  const c=[76.18009172947146,-86.50532032941677,24.01409824083091,-1.231739572450155,0.001208650973866179,-0.000005395239384953];
  let y=x,sum=1.000000000190015;
  const t=x+5.5-(x+0.5)*Math.log(x+5.5);
  for(const v of c)sum+=v/++y;
  return -t+Math.log(2.5066282746310005*sum/x);
}
// Regularized incomplete beta by the standard continued fraction (modified Lentz).
function incompleteBeta(a,b,x){
  if(x<=0)return 0;
  if(x>=1)return 1;
  if(x>(a+1)/(a+b+2))return 1-incompleteBeta(b,a,1-x);
  const front=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)+a*Math.log(x)+b*Math.log(1-x))/a,tiny=1e-300;
  let c=1,d=1-(a+b)*x/(a+1);d=1/(Math.abs(d)<tiny?tiny:d);
  let h=d;
  for(let m=1;m<=500;m++){
    let k=m*(b-m)*x/((a+2*m-1)*(a+2*m));
    d=1+k*d;d=1/(Math.abs(d)<tiny?tiny:d);c=1+k/c;if(Math.abs(c)<tiny)c=tiny;h*=d*c;
    k=-(a+m)*(a+b+m)*x/((a+2*m)*(a+2*m+1));
    d=1+k*d;d=1/(Math.abs(d)<tiny?tiny:d);c=1+k/c;if(Math.abs(c)<tiny)c=tiny;
    const step=d*c;h*=step;
    if(Math.abs(step-1)<1e-14)break;
  }
  return front*h;
}
// Student t: a t statistic from a handful of samples has fatter tails than the
// normal curve, so small samples must clear a higher bar.
export function studentTCdf(t,df){
  if(!(df>0)||Number.isNaN(t))return NaN;
  if(t===0)return 0.5;
  if(!finite(t))return t>0?1:0;
  const tail=incompleteBeta(df/2,0.5,df/(df+t*t))/2;
  return t>0?1-tail:tail;
}
export function studentTInv(p,df){
  if(!(p>0&&p<1)||!(df>0))return NaN;
  if(p<0.5)return -studentTInv(1-p,df);
  let lo=0,hi=1;
  while(studentTCdf(hi,df)<p&&hi<1e12)hi*=2;
  for(let i=0;i<200&&hi-lo>1e-12*Math.max(1,hi);i++){const mid=(lo+hi)/2;if(studentTCdf(mid,df)<p)lo=mid;else hi=mid;}
  return (lo+hi)/2;
}

// Daily simple returns between consecutive common closes. The first close is
// compared with the initial capital. A null mark breaks the chain.
export function returnsFromMarks(marks,key,initial){
  const out=[];let previous=finite(initial)&&initial>0?initial:null,gaps=0,missingMarks=0;
  for(const day of Array.isArray(marks)?marks:[]){
    const value=day?.equities?.[key];
    if(!finite(value)||value<=0){missingMarks++;if(previous!==null)gaps++;previous=null;continue;}
    if(previous!==null)out.push({date:day.date,r:value/previous-1});
    previous=value;
  }
  return {returns:out,gaps,missingMarks,sessions:Array.isArray(marks)?marks.length:0};
}

function drawdowns(rs){
  let equity=1,peak=1,max=0,run=0,longest=0;
  for(const r of rs){
    equity*=1+r;
    if(equity>=peak){peak=equity;run=0;}else{run++;longest=Math.max(longest,run);}
    max=Math.max(max,1-equity/peak);
  }
  return {maxDrawdown:max,longestDrawdownSessions:longest,total:equity-1};
}

// QuantStats-style tear sheet. Values are fractions (0.05 = 5%) except ratios.
export function tearSheet(series,benchmark=null){
  const rs=series.returns.map(x=>x.r),n=rs.length;
  const base={observations:n,gaps:series.gaps,missingMarks:series.missingMarks??null,unavailableReturns:Math.max(0,series.sessions-n),complete:series.gaps===0&&n>0&&n===series.sessions};
  if(n<2)return {...base,insufficient:true};
  const m=mean(rs),s=sd(rs),{skew,kurtosis}=moments(rs);
  // Compound returns and drawdowns need an unbroken path. Adjacent observations
  // still support per-day diagnostics, not a stitched equity curve.
  const dd=base.complete?drawdowns(rs):null;
  const growth=dd?1+dd.total:null;
  const cagr=dd?(growth>0?growth**(QUANT_PERIODS/n)-1:-1):null;
  const downside=Math.sqrt(rs.reduce((t,r)=>t+Math.min(r,0)**2,0)/n);
  const sorted=[...rs].sort((a,b)=>a-b),var95=quantile(sorted,0.05);
  // Empirical expected shortfall integrates exactly the worst 5% of
  // probability mass. Including every observation tied at VaR would make
  // 96 flat days dilute four severe losses into a falsely calm tail.
  const mass=n/20,whole=Math.floor(mass),rest=mass-whole;
  const cvar95=(sorted.slice(0,whole).reduce((sum,r)=>sum+r,0)+(rest?rest*sorted[whole]:0))/mass;
  const wins=rs.filter(r=>r>0),losses=rs.filter(r=>r<0);
  const gainSum=wins.reduce((t,r)=>t+r,0),lossSum=-losses.reduce((t,r)=>t+r,0);
  const sheet={...base,insufficient:false,
    totalReturn:dd?.total??null,cagr,volatility:s*Math.sqrt(QUANT_PERIODS),
    sharpe:s>0?m/s*Math.sqrt(QUANT_PERIODS):null,
    sortino:downside>0?m/downside*Math.sqrt(QUANT_PERIODS):null,
    maxDrawdown:dd?.maxDrawdown??null,longestDrawdownSessions:dd?.longestDrawdownSessions??null,
    calmar:dd&&dd.maxDrawdown>0?cagr/dd.maxDrawdown:null,
    var95,cvar95,skew,excessKurtosis:kurtosis===null?null:kurtosis-3,
    // Preserve the QuantStats non-flat conditional win rate as a separate
    // metric. Rising observed days include confirmed flat days, not missing returns.
    winRate:wins.length+losses.length?wins.length/(wins.length+losses.length):null,
    risingDayRate:wins.length/n,risingDays:wins.length,flatDays:n-wins.length-losses.length,
    profitFactor:lossSum>0?gainSum/lossSum:null,
    bestDay:sorted.at(-1),worstDay:sorted[0]};
  if(benchmark)sheet.versus=relative(series,benchmark);
  return sheet;
}

// Only dates where both books produced a return count; nothing is imputed.
function paired(series,benchmark){
  const b=new Map(benchmark.returns.map(x=>[x.date,x.r]));
  const out=[];
  for(const {date,r} of series.returns)if(b.has(date))out.push([r,b.get(date)]);
  return out;
}
function relative(series,benchmark){
  const pairs=paired(series,benchmark);
  if(pairs.length<2)return {observations:pairs.length,insufficient:true};
  const s=pairs.map(p=>p[0]),b=pairs.map(p=>p[1]),ex=pairs.map(([x,y])=>x-y);
  const cs=centered(s),cb=centered(b),ms=cs.average,mb=cb.average;
  let cov=0,vb=0;for(let i=0;i<pairs.length;i++){cov+=cs.deviations[i]*cb.deviations[i];vb+=cb.deviations[i]**2;}
  const beta=centeredSd(cb)>0&&vb>0?cov/vb:null,te=sd(ex);
  const up=pairs.filter(p=>p[1]>0),down=pairs.filter(p=>p[1]<0);
  const capture=rows=>{const bm=mean(rows.map(p=>p[1]));return rows.length&&bm?mean(rows.map(p=>p[0]))/bm:null;};
  return {observations:pairs.length,insufficient:false,
    excessTotal:series.gaps===0&&benchmark.gaps===0&&pairs.length===series.sessions&&pairs.length===benchmark.sessions?drawdowns(s).total-drawdowns(b).total:null,
    beta,alphaAnnual:beta===null?null:(ms-beta*mb)*QUANT_PERIODS,
    trackingError:te===null?null:te*Math.sqrt(QUANT_PERIODS),
    informationRatio:te>0?mean(ex)/te*Math.sqrt(QUANT_PERIODS):null,
    upCapture:capture(up),downCapture:capture(down)};
}

// Probabilistic Sharpe Ratio: probability that the true (per-period) Sharpe
// exceeds `benchmarkSharpe`, given sample length, skew and raw kurtosis.
export function probabilisticSharpe(rs,benchmarkSharpe=0){
  const n=rs.length,s=sd(rs);
  if(n<3||!(s>0))return null;
  const sr=mean(rs)/s,{skew,kurtosis}=moments(rs);
  if(skew===null)return null;
  const denom=1-skew*sr+(kurtosis-1)/4*sr*sr;
  if(!(denom>0))return null;
  return normalCdf((sr-benchmarkSharpe)*Math.sqrt(n-1)/Math.sqrt(denom));
}
// Expected maximum per-period Sharpe among `trials` unskilled strategies.
export function expectedMaxSharpe(trials,sharpeVariance){
  if(!(trials>1)||!(sharpeVariance>0))return 0;
  return Math.sqrt(sharpeVariance)*((1-EULER)*normalInv(1-1/trials)+EULER*normalInv(1-1/(trials*Math.E)));
}
// Deflated Sharpe Ratio. `trialSharpes` are per-period Sharpes of every
// variant tried on the same data, including the one being judged. When fewer
// than two are known the estimator variance (1+SR^2/2)/(n-1) is used instead.
export function deflatedSharpe(rs,{trials=1,trialSharpes=[]}={}){
  const n=rs.length,s=sd(rs);
  if(n<3||!(s>0))return null;
  const sr=mean(rs)/s;
  const known=trialSharpes.filter(finite);
  const count=Math.max(trials,known.length,1);
  const variance=known.length>=2?sd(known)**2:(1+sr*sr/2)/(n-1);
  const threshold=expectedMaxSharpe(count,variance);
  return {trials:count,thresholdAnnual:threshold*Math.sqrt(QUANT_PERIODS),probability:probabilisticSharpe(rs,threshold)};
}

// Small deterministic PRNG so the same file always gives the same p-value.
function rng(seed){
  let x=seed>>>0||0x9e3779b9;
  return ()=>{x^=x<<13;x>>>=0;x^=x>>>17;x^=x<<5;x>>>=0;return x/4294967296;};
}
// One-sided block sign-flip test of mean excess return > 0. Blocks keep
// short-range autocorrelation together; whole blocks flip sign under H0.
export function signFlipPValue(excess,{block=5,draws=2000,seed=20261209}={}){
  const n=excess.length;
  if(n<10)return null;
  const blocks=[];
  for(let i=0;i<n;i+=block)blocks.push(excess.slice(i,i+block).reduce((t,x)=>t+x,0));
  const observed=blocks.reduce((t,x)=>t+x,0),next=rng(seed);
  let hits=0;
  for(let k=0;k<draws;k++){
    let total=0;for(const v of blocks)total+=next()<0.5?-v:v;
    if(total>=observed-1e-15)hits++;
  }
  return (hits+1)/(draws+1);
}
// Fraction of contiguous windows with positive mean excess return.
export function walkForward(excess,windows=4){
  const size=Math.floor(excess.length/windows);
  if(size<5)return null;
  const rows=[];
  for(let w=0;w<windows;w++){
    const part=excess.slice(w*size,w===windows-1?excess.length:(w+1)*size);
    rows.push(mean(part));
  }
  return {windows:rows.length,positive:rows.filter(x=>x>0).length,means:rows};
}
// Outperformance over a realized window means compounded account growth,
// not a positive arithmetic daily difference (volatility drag reverses it).
// Use paired log growth to compare books without overflow and without
// compounding their daily difference as if it were a portfolio return.
export function walkForwardPaired(strategy,benchmark,windows=4){
  if(!Array.isArray(strategy)||!Array.isArray(benchmark)||strategy.length!==benchmark.length
    ||!Number.isInteger(windows)||windows<1||strategy.some(r=>!finite(r)||r<=-1)||benchmark.some(r=>!finite(r)||r<=-1))return null;
  const size=Math.floor(strategy.length/windows);
  if(size<5)return null;
  const relativeLogGrowth=[];
  for(let w=0;w<windows;w++){
    const start=w*size,end=w===windows-1?strategy.length:(w+1)*size;
    let d=0;for(let i=start;i<end;i++)d+=Math.log1p(strategy[i])-Math.log1p(benchmark[i]);
    relativeLogGrowth.push(d);
  }
  return {windows,positive:relativeLogGrowth.filter(x=>x>1e-12).length,relativeLogGrowth};
}
// Benjamini-Hochberg adjusted q-values, same order as input. Nulls stay null.
export function benjaminiHochberg(pvalues){
  const idx=pvalues.map((p,i)=>[p,i]).filter(([p])=>finite(p)).sort((a,b)=>a[0]-b[0]);
  const m=idx.length,out=pvalues.map(()=>null);
  let min=1;
  for(let k=m-1;k>=0;k--){
    const [p,i]=idx[k];min=Math.min(min,p*m/(k+1));out[i]=Math.min(1,min);
  }
  return out;
}

export const ROBUSTNESS_RULES=Object.freeze({
  minObservations:40,maxPValue:0.05,maxQValue:0.10,minDeflated:0.95,minWalkForward:0.75,
});
const ruleText={
  'net-excess':'기본 비용 차감 후 첫 바스켓 보유보다 높음',
  'cost-stress':'비용 2배에서도 첫 바스켓 보유보다 높음',
  'sign-flip':'블록 부호 순열검정 p < 0.05',
  'fdr':'여러 전략을 함께 본 BH 보정 q < 0.10',
  'deflated-sharpe':'초과수익의 시도 수 보정 샤프(DSR) ≥ 95%',
  'walk-forward':'4개 연속 구간 중 3개 이상 누적수익 우위',
};
export const robustnessRuleText=ruleText;

// Gate each active strategy against the fixed first-basket book. A strategy
// that survives every rule is a candidate for further paper observation only.
export function robustnessGate(dailyMarks,initialKrw,{strategies=['momentum','matched','filtered'],benchmark='fixed',extraTrials=0,execution=null}={}){
  const dates=Array.isArray(dailyMarks)?dailyMarks.map(d=>d?.date):[];
  const dateGrid=dates.length>0&&dates.every((d,i)=>typeof d==='string'&&!!d&&(i===0||d>dates[i-1]));
  const complete=(a,b,pairs)=>dateGrid&&a.gaps===0&&b.gaps===0&&a.missingMarks===0&&b.missingMarks===0&&pairs.length===dates.length&&a.returns.length===dates.length&&b.returns.length===dates.length;
  const get=key=>returnsFromMarks(dailyMarks,key,initialKrw);
  const base1=get(benchmark+'-1'),base2=get(benchmark+'-2');
  const rows=strategies.map(id=>{
    const s1=get(id+'-1'),s2=get(id+'-2');
    const p1=paired(s1,base1),p2=paired(s2,base2);
    const excess=p1.map(([a,b])=>a-b);
    const growth=a=>a.reduce((g,r)=>g*(1+r),1)-1;
    const normalComplete=complete(s1,base1,p1),stressComplete=complete(s2,base2,p2);
    const net1=normalComplete?growth(p1.map(p=>p[0]))-growth(p1.map(p=>p[1])):null;
    const net2=stressComplete?growth(p2.map(p=>p[0]))-growth(p2.map(p=>p[1])):null;
    const executionReasons=[];
    if(execution){
      if(!execution.evaluated||execution.skipped)executionReasons.push('incomplete-selection');
      const relevant=[execution.variants?.[id+'-1'],execution.variants?.[id+'-2'],execution.variants?.[benchmark+'-1'],execution.variants?.[benchmark+'-2']];
      if(relevant.some(v=>!v||v.paused||v.blockedRounds||v.partialRounds||v.unmarked||!v.latestCommon||!v.reconciled))executionReasons.push('execution-unverified');
      if(relevant.some(v=>!v?.fills))executionReasons.push('no-observed-fills');
    }
    // DSR is judged on the excess series: beating buy-and-hold is the claim under test.
    const rs=excess;
    return {id,observations:excess.length,stressObservations:p2.length,gaps:s1.gaps+base1.gaps+s2.gaps+base2.gaps,missingMarks:s1.missingMarks+base1.missingMarks+s2.missingMarks+base2.missingMarks,normalComplete,stressComplete,dateGrid,executionReasons,net1,net2,excess,rs,
      pValue:signFlipPValue(excess),walk:walkForwardPaired(p1.map(p=>p[0]),p1.map(p=>p[1]))};
  });
  const inferable=r=>r.normalComplete&&r.stressComplete&&!r.executionReasons.length&&r.observations>=ROBUSTNESS_RULES.minObservations&&r.stressObservations>=ROBUSTNESS_RULES.minObservations;
  // Incomplete strategies must not make another strategy's multiple-test
  // correction easier. Count each attempted strategy, but give its unverified
  // hypothesis a conservative p=1 rather than an artificially small p.
  const trialSharpes=rows.map(r=>{const s=sd(r.rs);return inferable(r)&&s>0?mean(r.rs)/s:null;});
  const q=benjaminiHochberg(rows.map(r=>inferable(r)&&finite(r.pValue)?r.pValue:1));
  return rows.map((row,i)=>{
    const dsr=inferable(row)?deflatedSharpe(row.rs,{trials:rows.length+extraTrials,trialSharpes}):null;
    const checks=[
      ['net-excess',finite(row.net1)?row.net1>0:null,row.net1],
      ['cost-stress',finite(row.net2)?row.net2>0:null,row.net2],
      ['sign-flip',finite(row.pValue)?row.pValue<ROBUSTNESS_RULES.maxPValue:null,row.pValue],
      ['fdr',inferable(row)&&finite(q[i])?q[i]<ROBUSTNESS_RULES.maxQValue:null,inferable(row)?q[i]:null],
      ['deflated-sharpe',finite(dsr?.probability)?dsr.probability>=ROBUSTNESS_RULES.minDeflated:null,dsr?.probability??null],
      ['walk-forward',row.walk?row.walk.positive/row.walk.windows>=ROBUSTNESS_RULES.minWalkForward:null,row.walk?row.walk.positive/row.walk.windows:null],
    ].map(([rule,pass,value])=>({rule,label:ruleText[rule],pass:!inferable(row)?null:pass,value}));
    const reasons=[...row.executionReasons];
    if(row.observations<ROBUSTNESS_RULES.minObservations||row.stressObservations<ROBUSTNESS_RULES.minObservations)reasons.push('short-sample');
    if(!row.dateGrid)reasons.push('invalid-date-grid');
    if(!row.normalComplete||!row.stressComplete)reasons.push('missing-closes');
    if(checks.some(c=>c.pass===null))reasons.push('unmeasured-check');
    const verdict=reasons.length?'insufficient':checks.every(c=>c.pass)?'survived':'rejected';
    return {strategy:row.id,benchmark,verdict,reasons,observations:row.observations,stressObservations:row.stressObservations,gaps:row.gaps,missingMarks:row.missingMarks,
      deflated:dsr,walkForward:row.walk&&{windows:row.walk.windows,positive:row.walk.positive},checks};
  });
}

export function researchTearSheets(dailyMarks,initialKrw,keys,benchmark='fixed'){
  const cache=new Map(),get=key=>{if(!cache.has(key))cache.set(key,returnsFromMarks(dailyMarks,key,initialKrw));return cache.get(key);};
  return Object.fromEntries(keys.map(key=>{
    const base=benchmark+'-'+key.split('-').at(-1);
    return [key,tearSheet(get(key),key===base?null:get(base))];
  }));
}

// A shared market interval is one inference unit regardless of how many
// symbols were scored. Intersections include both endpoints and are transitive.
function decisionWindowMeans(rows){
  const blocks=[];
  for(const row of rows){
    const last=blocks.at(-1);
    if(last&&row.entry<=last.end){
      if(row.exit>last.end)last.end=row.exit;
      last.total+=row.netBps;last.count++;
    }else blocks.push({end:row.exit,total:row.netBps,count:1});
  }
  return blocks.map(b=>b.total/b.count);
}

function windowSignTest(means){
  if(!means.length)return null;
  if(means.length>12)return signFlipPValue(means,{block:1});
  // One-sided enumeration includes the observed sign assignment and ties.
  const absolute=means.map(Math.abs),observed=means.reduce((a,b)=>a+b,0);
  const tol=16*Number.EPSILON*Math.max(1,absolute.reduce((a,b)=>a+b,0));
  let hits=0;
  const visit=(i,sum)=>{
    if(i===absolute.length){if(sum>=observed-tol)hits++;return;}
    visit(i+1,sum+absolute[i]);visit(i+1,sum-absolute[i]);
  };
  visit(0,0);return hits/2**means.length;
}

// Descriptive fields are per paper decision. Inference first removes
// repeated overlapping scores on a symbol, then gives nonoverlapping market
// windows equal weight. Distinct windows may still share regime exposure.
export function decisionEdge(rounds,{basis='nextSessionOpen',minSample=20,evidenceAsOf=null,now=Date.now()}={}){
  const {list,invalid,conflicts,duplicates,unverifiedEconomics,unresolved}=normaliseAuditDecisions(Array.isArray(rounds)?rounds:[],{basis,evidenceAsOf,now});
  const unreadable=invalid>0||conflicts>0||!Array.isArray(rounds),incomplete=unresolved.length>0,withhold=unreadable||incomplete;
  const rows=list.map(d=>({symbol:d.symbol,decision:d.decision,entry:d.entryDay,exit:d.exitDay,netBps:d.netBps}));
  rows.sort((a,b)=>a.entry<b.entry?-1:a.entry>b.entry?1:a.exit<b.exit?-1:a.exit>b.exit?1:String(a.symbol).localeCompare(String(b.symbol)));
  const lastExit=new Map(),kept=[];let overlapping=0;
  for(const r of rows){
    if((lastExit.get(r.symbol)??'')>=r.entry){overlapping++;continue;}
    lastExit.set(r.symbol,r.exit);kept.push(r);
  }
  const summarize=list=>{
    const x=list.map(r=>r.netBps),n=x.length;
    if(!n)return {n:0,blockCount:0,blockMeanBps:null,tStat:null,pValue:null};
    const sorted=[...x].sort((a,b)=>a-b);
    const blocks=decisionWindowMeans(list),blockCount=blocks.length,blockMeanBps=mean(blocks),s=sd(blocks);
    return {n,meanBps:mean(x),medianBps:quantile(sorted,0.5),hitRate:x.filter(v=>v>0).length/n,
      blockCount,blockMeanBps,tStat:!withhold&&s>0&&blockCount>=3?blockMeanBps/s*Math.sqrt(blockCount):null,pValue:withhold?null:windowSignTest(blocks)};
  };
  const all=summarize(kept),change=summarize(kept.filter(r=>r.decision==='change')),hold=summarize(kept.filter(r=>r.decision!=='change'));
  const verdict=unreadable?'unreadable':incomplete?'incomplete-evidence':all.blockCount<minSample?'insufficient-sample':all.blockMeanBps>0&&finite(all.pValue)&&all.pValue<0.05?'edge-observed':'edge-not-shown';
  return {basis,verdict,minSample,invalid,conflicts,duplicates,unverifiedEconomics,unresolvedOutcomes:unresolved.length,unresolvedReasons:Object.fromEntries([...new Set(unresolved.map(r=>r.reason))].sort().map(reason=>[reason,unresolved.filter(r=>r.reason===reason).length])),overlappingSkipped:overlapping,all,change,hold,
    note:(incomplete?'저장된 판단 '+unresolved.length+'건의 결과 근거 누락으로 관측 평균만 표시하고 추론을 보류합니다. ':'')+(unverifiedEconomics?'과거 형식 '+unverifiedEconomics+'건은 시세·비용을 다시 계산할 수 없는 참고값입니다. ':'')+'평균 bp와 적중률은 비용 차감 후 건별 결과입니다. 검정은 기간이 겹치는 종목을 한 묶음으로 보며 각 기간에 같은 비중을 줍니다. 연속해서 겹치면 전체가 한 기간입니다. 서로 다른 기간도 같은 시장 흐름을 탈 수 있어, 관찰 결과는 수익성의 증명이 아닙니다.'};
}

// Probability of Backtest Overfitting by combinatorially symmetric cross-validation
// (Bailey, Borwein, Lopez de Prado & Zhu 2017). `series` holds one equal-length
// per-period return array per strategy tried on the same dates. Time is cut into
// `blocks` contiguous parts; for every half/half split the in-sample Sharpe winner
// is ranked out of sample. PBO is the share of splits where it lands at or below
// the median. Above 0.5 means picking the backtest winner did worse than chance.
// Independent JavaScript implementation; QuantDinger (Apache-2.0) was read for comparison.
export function backtestOverfitting(series,{blocks=16,maxSplits=5000,seed=20261209}={}){
  const n=Array.isArray(series)?series.length:0;
  if(n<2||!Number.isInteger(blocks)||blocks<4||blocks>20||blocks%2||!Number.isInteger(maxSplits)||maxSplits<1||maxSplits>200000)
    return {available:false,reason:'전략 2개 이상, 4~20의 짝수 구간, 유효한 분할 수가 필요합니다.'};
  const T=series[0]?.length;
  if(!(T>=blocks*5)||series.some(s=>!Array.isArray(s)||s.length!==T||s.some(x=>!finite(x))))
    return {available:false,reason:'같은 기간 길이와 구간마다 5개 이상의 유한한 수익률이 필요합니다.'};
  const size=Math.floor(T/blocks);
  const stats=series.map(s=>Array.from({length:blocks},(_,b)=>{
    const part=s.slice(b*size,b===blocks-1?T:(b+1)*size);
    // A centered second moment avoids the cancellation of sum(x^2) -
    // n*mean^2 when the strategy varies only slightly around its mean.
    const m=mean(part),m2=part.reduce((sum,x)=>sum+(x-m)**2,0);
    return {n:part.length,m,m2};
  }));
  const sharpe=(i,set)=>{
    let count=0,m=0,m2=0;
    for(const b of set){
      const p=stats[i][b],combined=count+p.n,delta=p.m-m;
      if(!count){count=p.n;m=p.m;m2=p.m2;continue;}
      m2+=p.m2+delta*delta*(count*p.n/combined);
      m+=delta*(p.n/combined);count=combined;
    }
    const stdev=Math.sqrt(m2/(count-1));
    if(!finite(m)||!finite(stdev)||stdev<=1e-12*Math.abs(m))return null;
    const ratio=m/stdev;return finite(ratio)?ratio:null;
  };
  const splits=[];
  (function pick(start,chosen){
    if(chosen.length===blocks/2){splits.push(chosen.slice());return;}
    for(let b=start;b<=blocks-(blocks/2-chosen.length);b++){chosen.push(b);pick(b+1,chosen);chosen.pop();}
  })(0,[]);
  let used=splits;
  if(splits.length>maxSplits){
    const next=rng(seed);used=[];const taken=new Set();
    while(used.length<maxSplits){const i=Math.floor(next()*splits.length);if(!taken.has(i)){taken.add(i);used.push(splits[i]);}}
  }
  const logits=[];let below=0,tiedSplits=0,invalidSplits=0;
  for(const train of used){
    const inTrain=new Set(train),test=[...Array(blocks).keys()].filter(b=>!inTrain.has(b));
    const ins=Array.from({length:n},(_,i)=>sharpe(i,train)),oos=Array.from({length:n},(_,i)=>sharpe(i,test));
    // A strategy without a defined Sharpe cannot be ranked as zero; doing
    // so can arbitrarily choose an in-sample winner or change its OOS rank.
    if(ins.some(x=>x===null)||oos.some(x=>x===null)){invalidSplits++;continue;}
    const bestIs=Math.max(...ins),winners=ins.flatMap((x,i)=>x===bestIs?[i]:[]);
    if(winners.length>1)tiedSplits++;
    const weight=1/winners.length;
    const splitLogits=[];
    for(const best of winners){
      const rank=oos.filter(x=>x<oos[best]).length+1+(oos.filter(x=>x===oos[best]).length-1)/2;
      const w=rank/(n+1),logit=Math.log(w/(1-w));
      splitLogits.push(logit);
    }
    splitLogits.sort((a,b)=>a-b);
    logits.push(...splitLogits.map(logit=>({logit,weight})));
    below+=splitLogits.filter(logit=>logit<=0).length*weight;
  }
  if(invalidSplits)return {available:false,strategies:n,blocks,splits:used.length,invalidSplits,reason:`분할 ${invalidSplits}개에서 수익률 변동성이 0이거나 샤프 비율이 정의되지 않아 PBO 판정을 보류합니다.`};
  logits.sort((a,b)=>a.logit-b.logit||a.weight-b.weight);
  const middle=used.length/2;let acc=0, medianLogit=logits.at(-1).logit;
  for(let i=0;i<logits.length;i++){
    acc+=logits[i].weight;
    if(acc>middle+1e-9){medianLogit=logits[i].logit;break;}
    if(Math.abs(acc-middle)<=1e-9){medianLogit=(logits[i].logit+(logits[i+1]?.logit??logits[i].logit))/2;break;}
  }
  return {available:true,strategies:n,blocks,splits:used.length,tiedSplits,probability:below/used.length,medianLogit};
}
