export const comparisonCapital = 10000;
const fee = 0.001;
const slippage = 0.0005;
const names = ['ai','equal','noDebate'];
export const time = value => typeof value==='string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;

function setWeights(book, counts, quotes, weights) {
  const values=counts.map((units,index)=>units*quotes[index]);
  const gross=book.cash+values.reduce((sum,value)=>sum+value,0);
  const cost = equity => weights.reduce((result,bps,index)=>{
    const delta=equity*bps/10000-values[index];
    return result+Math.abs(delta)*(slippage+fee*(delta>=0?1+slippage:1-slippage));
  },0);
  let low=0, high=gross;
  for(let i=0;i<42;i++){
    const middle=(low+high)/2;
    if(middle+cost(middle)>gross) high=middle;
    else low=middle;
  }
  const equity=(low+high)/2;
  book.units=weights.map((bps,index)=>equity*bps/10000/quotes[index]);
  book.cash=equity*(1-weights.reduce((sum,bps)=>sum+bps,0)/10000);
  book.cost+=cost(equity);
}

export function runComparison(input,expectedSymbols) {
  const {symbols,frames}=input || {};
  if (!Array.isArray(symbols) || symbols.length!==10 || new Set(symbols).size!==10
    || !symbols.every(symbol=>expectedSymbols.includes(symbol)) || !Array.isArray(frames) || frames.length>700) {
    throw Error('비교 기록에는 동일한 10종목과 최대 700개 시세 구간이 필요합니다.');
  }
  const records = frames.map((frame,index)=>{
    const start=time(frame?.at), closeAt=start+1800000;
    if (!Number.isFinite(start) || (index>0 && start<time(frames[index-1]?.at)+1800000)) throw Error('비교 시세는 겹치지 않는 시간순 30분봉이어야 합니다.');
    const prices = key => symbols.map(symbol=>{
      const price=frame[key]?.[symbol];
      if (!Number.isFinite(price) || price<=0 || price>1e7) throw Error('10종목의 공통 시가와 종가가 필요합니다.');
      return price;
    });
    const targets = key=>{
      if (frame[key]===null) return null;
      const weights=symbols.map(symbol=>frame[key]?.[symbol]);
      if (weights.some(bps=>!Number.isInteger(bps)||bps<100||bps>1000) || weights.reduce((a,b)=>a+b,0)>8000) {
        throw Error('비교 목표는 10종목 각각 1~10%와 현금 20% 이상이어야 합니다.');
      }
      return weights;
    };
    const hasPlan=Object.hasOwn(frame,'ai') || Object.hasOwn(frame,'noDebate');
    const decidedAt=time(frame.decidedAt);
    const paired=Object.hasOwn(frame,'noDebate');
    if (hasPlan && (!Object.hasOwn(frame,'ai') || !Number.isFinite(decidedAt) || decidedAt<closeAt || (paired && frame.isolated!==true))) {
      throw Error('판정 시각과 토론 생략 전략의 독립 실행 여부가 필요합니다.');
    }
    return {start,closeAt,open:prices('open'),close:prices('close'),
      plans:hasPlan?{at:decidedAt,ai:targets('ai'),paired,noDebate:paired?targets('noDebate'):null}:null};
  });
  if (!records.length) return null;
  const books=Object.fromEntries(names.map(name=>[name,{cash:comparisonCapital,units:Array(10).fill(0),
    cost:0,peak:comparisonCapital,drawdown:0,history:[],usedAt:0}]));
  const plans=records.flatMap(frame=>frame.plans?[frame.plans]:[]).sort((a,b)=>a.at-b.at);
  if (plans.some((plan,index)=>index>0 && plan.at===plans[index-1].at)) throw Error('비교 판정 시각이 중복됐습니다.');
  let planIndex=0, eligible=null, pairedRounds=0, appliedRounds=0, completeComparison=true;
  for (const [index,frame] of records.entries()) {
    while (planIndex<plans.length && plans[planIndex].at<frame.start) eligible=plans[planIndex++];
    if (eligible && books.ai.usedAt!==eligible.at) {
      appliedRounds++;
      if (eligible.paired) pairedRounds++;
      else completeComparison=false;
    }
    for (const name of names) {
      const book=books[name];
      if (index===0) setWeights(book,book.units,frame.open,Array(10).fill(800));
      if (name!=='equal' && eligible && book.usedAt!==eligible.at) {
        if (eligible[name]) setWeights(book,book.units,frame.open,eligible[name]);
        book.usedAt=eligible.at;
      }
      const equity=book.cash+book.units.reduce((sum,units,i)=>sum+units*frame.close[i],0);
      book.peak=Math.max(book.peak,equity);
      book.drawdown=Math.max(book.drawdown,1-equity/book.peak);
      book.history.push({t:new Date(frame.closeAt).toISOString(),value:equity});
    }
  }
  return {
    startedAt:new Date(records[0].start).toISOString(),
    asOf:new Date(records.at(-1).closeAt).toISOString(),
    observations:records.length,pairedRounds,appliedRounds,
    strategies:Object.fromEntries(names.filter(name=>name!=='noDebate'||completeComparison).map(name=>{
      const book=books[name], equity=book.history.at(-1).value;
      const last=records.at(-1);
      const positions=Object.fromEntries(symbols.map((symbol,i)=>[symbol,{units:book.units[i],mark:last.close[i],at:new Date(last.closeAt).toISOString()}]));
      return [name,{equity,cash:book.cash,positions,netReturn:equity/comparisonCapital-1,drawdown:book.drawdown,cost:book.cost,history:book.history}];
    }))
  };
}

export function jurySummary(votes) {
  if (!Array.isArray(votes)) return null;
  const counted=new Map();
  for (const vote of votes.slice(0,3)) {
    const voter=typeof vote?.voter==='string'?vote.voter.trim().slice(0,60):'';
    if (!voter || counted.has(voter) || !['buy','sell','hold'].includes(vote.action)) continue;
    const originIds = Array.isArray(vote.origins) ? vote.origins.slice(0,8).map(value=>
      typeof value==='string'?value.trim().toLowerCase().slice(0,140):'').filter(Boolean) : [];
    counted.set(voter,{action:vote.action,originIds});
  }
  if (!counted.size) return null;
  const results=['buy','sell','hold'].map(action=>{
    const supporters=[...counted.values()].filter(vote=>vote.action===action);
    return {action,votes:supporters.length,independentSources:new Set(supporters.flatMap(vote=>vote.originIds)).size};
  });
  return {received:counted.size,results};
}
