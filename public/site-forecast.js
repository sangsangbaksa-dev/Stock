// 그래프 예측 구간. 방향은 맞히려 하지 않는다.
// 2013~2026 KRX 재현에서 모멘텀·반전·LightGBM 5일 예측이 모두 비용 뒤 이득이 없었으므로
// 중앙선은 마지막 값(변화 없음)이고, 폭만 최근 변동성으로 정한다.
// 폭: EWMA(λ=0.94) 변동성 × 과거 표준화 수익률의 경험 분위수(표본 40개 미만이면 정규 분위수) × √h.
// 예측 시각은 KRX 정규장(09:00~15:30 KST)만 이어 붙인다. 주말, 날짜가 정해진 공휴일,
// 근로자의 날, 연말 휴장일은 건너뛴다. 설·추석·대체공휴일은 휴장일 목록이 있는 해(krx-sessions.js)만 안다.

import {isKrxSession,adjacentKrxSessions,krxEvidenceSession,isKrxValuationMark} from './krx-sessions.js';

const KST=9*3600000, DAY=86400000;
const finite=Number.isFinite;

// 표준정규 분위수(Acklam 근사, 오차 1e-9 수준)
export function normalQuantile(p){
  if(!(p>0&&p<1))return NaN;
  const a=[-39.69683028665376,220.9460984245205,-275.9285104469687,138.357751867269,-30.66479806614716,2.506628277459239];
  const b=[-54.47609879822406,161.5858368580409,-155.6989798598866,66.80131188771972,-13.28068155288572];
  const c=[-0.007784894002430293,-0.3223964580411365,-2.400758277161838,-2.549732539343734,4.374664141464968,2.938163982698783];
  const d=[0.007784695709041462,0.3224671290700398,2.445134137142996,3.754408661907416];
  const lo=.02425;
  if(p<lo){const q=Math.sqrt(-2*Math.log(p));return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  if(p>1-lo)return -normalQuantile(1-p);
  const q=p-.5,r=q*q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

function quantile(sorted,p){
  const i=(sorted.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);
  return sorted[lo]+(sorted[hi]-sorted[lo])*(i-lo);
}

// 값 목록 → 한 걸음 로그수익률의 변동성과 꼬리 분위수
export function volatilityModel(values,{lookback=120,lambda=.94,level=.8}={}){
  const v=values.filter(x=>finite(x)&&x>0).slice(-(lookback+1));
  const r=[];for(let i=1;i<v.length;i++)r.push(Math.log(v[i]/v[i-1]));
  return volatilityReturns(r,{lambda,level});
}
function volatilityReturns(r,{lambda=.94,level=.8}={}){
  if(r.length<10)return null;
  // 첫 10개 표본분산으로 시작하는 EWMA. 표준화는 그 시점 이전 분산으로만 한다(미래 누수 없음).
  let s2=r.slice(0,10).reduce((n,x)=>n+x*x,0)/10;
  const z=[];
  for(let i=10;i<r.length;i++){const sd=Math.sqrt(s2);if(sd>0)z.push(r[i]/sd);s2=lambda*s2+(1-lambda)*r[i]*r[i];}
  const sigma=Math.sqrt(s2);
  const tail=(1-level)/2;
  let zLo=normalQuantile(tail),zHi=normalQuantile(1-tail),method='normal';
  if(z.length>=40){const s=[...z].sort((a,b)=>a-b);zLo=Math.min(zLo,quantile(s,tail));zHi=Math.max(zHi,quantile(s,1-tail));method='empirical';}
  return {sigma,zLo,zHi,samples:r.length,method,level};
}

// 날짜가 고정된 휴장일. 연말 휴장은 12/31이고 주말이면 직전 평일(krx-season.js와 같은 규칙).
const fixedHoliday=/-(01-01|03-01|05-01|05-05|06-06|08-15|10-03|10-09|12-25)$/;
export function krxOpenDay(day){
  if(!isKrxSession(day)||fixedHoliday.test(day))return false;
  let end=Date.parse(day.slice(0,4)+'-12-31T00:00:00Z');
  while([0,6].includes(new Date(end).getUTCDay()))end-=DAY;
  return day!==new Date(end).toISOString().slice(0,10);
}
const dayKst=t=>new Date(t+KST).toISOString().slice(0,10);
const forecastSession=(t,calendar)=>{
  const day=dayKst(t);
  if(calendar&&Object.hasOwn(calendar,day))return krxEvidenceSession(day,calendar);
  return krxOpenDay(day)?krxEvidenceSession(day):null;
};

// 예측 범위를 실제로 낼 수 있는 호가로 맞춘다. 하한은 내리고 상한은 올려 범위가 좁아지지 않게 한다.
// tick(가격) → 호가 단위(원)
export function tickRange(lo,hi,tick){
  if(!(lo>0&&hi>=lo))return null;
  const a=tick(lo),b=tick(hi);
  return {lo:Math.max(tick(1),Math.floor(lo/a+1e-9)*a),hi:Math.ceil(hi/b-1e-9)*b};
}
function kstMidnight(t){return Math.floor((t+KST)/DAY)*DAY-KST;}

// 마지막 시각 뒤로 같은 간격의 정규장 시각 n개
export function futureTimes(times,n,{stepMs=null,calendar}={}){
  const ms=times.map(t=>typeof t==='number'?t:Date.parse(t)).filter(finite).sort((a,b)=>a-b);
  if(ms.length<2||!(n>0))return [];
  const gaps=[];for(let i=1;i<ms.length;i++){const g=ms[i]-ms[i-1];if(g>0)gaps.push(g);}
  gaps.sort((a,b)=>a-b);
  const step=stepMs??gaps[Math.floor(gaps.length/2)];
  if(!finite(step)||step<=0)return [];
  const out=[];let t=ms.at(-1);
  if(step>=DAY*.9){
    for(let i=0;out.length<n&&i<3660;i++){t+=DAY;const session=forecastSession(t,calendar);if(session)out.push(calendar?session.close:t);}
  }else{
    // A validated declared trading session controls both endpoints. On the
    // 30-minute model, never invent a partial closing bar or off-grid mark.
    const exact=step===30*60000;
    const usable=session=>session&&(!exact||session.open%step===0&&session.close%step===0&&session.close-session.open>=step);
    let day=kstMidnight(t);
    for(let i=0;out.length<n&&i<3660+n;i++){
      const session=forecastSession(day,calendar);
      if(usable(session)){
        const start=exact?session.open+step:Math.min(session.open+step,session.close);
        let next=t<start?start:start+(Math.floor((t-start)/step)+1)*step;
        if(next<=session.close){t=next;out.push(t);continue;}
      }
      day+=DAY;
    }
  }
  return out.map(x=>new Date(x).toISOString());
}

// points: [{t,v}] → {center:[{t,v}], band:[{t,lo,hi}], sigma, method} | null
const halfHour=30*60000;
function intradayModel(clean,{lookback,lambda,level,calendar}){
  // A missing/opening/overnight interval is not a thirty-minute return.
  // The latest completed session must still have adjacent samples, or
  // the immediately previous completed session. No stale daily compression.
  const sample=clean.slice(-(lookback+1)),returns=[];let lastPair=null;
  for(let i=1;i<sample.length;i++){
    const a=sample[i-1],b=sample[i],end=Date.parse(b.t),prior=Date.parse(a.t);
    if(end-prior!==halfHour||dayKst(end)!==dayKst(prior)||!isKrxValuationMark(prior,calendar)||!isKrxValuationMark(end,calendar))continue;
    returns.push(Math.log(b.v/a.v));lastPair=end;
  }
  const last=Date.parse(sample.at(-1)?.t),lastDay=dayKst(last);
  if(lastPair===null||!isKrxValuationMark(last,calendar))return null;
  const pairDay=dayKst(lastPair);
  if(pairDay===lastDay){
    if(last-lastPair>2*halfHour)return null;
  }else {
    const previous=forecastSession(lastPair,calendar),current=forecastSession(last,calendar);
    if(!previous||!current||!adjacentKrxSessions(pairDay,lastDay,calendar)||lastPair<previous.close-90*60000||
      last>current.open+60*60000)return null;
  }
  return volatilityReturns(returns,{lambda,level});
}
export function forecastBand(points,{horizon=13,level=.8,lookback=120,lambda=.94,cadence=null,calendar}={}){
  const clean=(points||[]).filter(p=>p&&finite(p.v)&&p.v>0&&finite(Date.parse(p.t)));
  if(clean.length<2)return null;
  const intraday=cadence==='30min';
  const model=intraday?intradayModel(clean,{lookback,lambda,level,calendar}):volatilityModel(clean.map(p=>p.v),{lookback,lambda,level});
  if(!model||!(model.sigma>0))return null;
  const times=futureTimes(clean.map(p=>p.t),horizon,{stepMs:intraday?halfHour:null,calendar});
  if(!times.length)return null;
  const last=clean.at(-1);
  const center=[{t:last.t,v:last.v}],band=[{t:last.t,lo:last.v,hi:last.v}];
  times.forEach((t,i)=>{
    const s=model.sigma*Math.sqrt(i+1);
    center.push({t,v:last.v});
    band.push({t,lo:last.v*Math.exp(model.zLo*s),hi:last.v*Math.exp(model.zHi*s)});
  });
  return {center,band,sigma:model.sigma,method:model.method,level,horizon:times.length,samples:model.samples};
}

// Display a complete future horizon only while its first unobserved mark
// is still ahead. A historical model is not a current forecast.
export function liveForecastBand(points,{now=Date.now(),...options}={}){
  const fc=forecastBand(points,options);
  return fc&&Number.isFinite(now)&&Date.parse(fc.band[1]?.t)>now?fc:null;
}
export function firstForecastMark(points,calendar){
  return Date.parse(futureTimes((points||[]).map(p=>p.t),1,{stepMs:halfHour,calendar})[0]);
}
