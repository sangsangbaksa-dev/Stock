import {readKrxResearchInput} from '../public/krx-research.js';
import {cleanIndustryLabel} from '../public/krx-industry.js';
import {krxSymbol} from '../public/krx-result.js';
import {krxReplaySession} from '../public/krx-paper-execution.js';

const average=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const fixedCash=.20;
const take=(n,k,visit,chosen=[],start=0)=>{
  if(chosen.length===k){visit(chosen);return;}
  for(let j=start;j<=n-k+chosen.length;j++)take(n,k,visit,[...chosen,j],j+1);
};
const checkedPrice=q=>!q?.halted&&!q?.corporateAction&&Number.isFinite(q?.signalClose)&&q.signalClose>0?q.signalClose:null;

// Only pre-holdout rows may enter eligibility, covariance, or the optimizer.
export function runKrxQuantBenchmark(input,{symbols,pick=10,asOf=Date.now()}={}) {
  const {sessions,cutoff,inputKind,source,calendar}=readKrxResearchInput(input,{asOf});
  if(!Array.isArray(symbols)||symbols.length>18||symbols.length<pick||new Set(symbols).size!==symbols.length||
    !symbols.every(krxSymbol)||!Number.isInteger(pick)||pick<3||pick>10)
    throw Error('중복 없는 국내 종목코드 3~18개와 목표 종목 수 3~10개를 지정하세요.');
  const roster=[...symbols].sort(), training=sessions.slice(cutoff-63,cutoff), anchor=training.at(-1);
  const sector=roster.map(s=>{
    const label=cleanIndustryLabel(anchor.universe[s]?.sector);
    if(!label||anchor.universe[s]?.state!=='eligible')throw Error('학습 종료일의 적격 종목·업종을 확인하세요: '+s);
    return label.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
  });
  const capacity=Math.floor((.30*pick+1e-12)/(1-fixedCash));
  const prices=roster.map(s=>training.map(row=>{
    const p=Object.hasOwn(row.universe,s)?checkedPrice(row.quotes[s]):null;
    if(p==null)throw Error('사전 학습 기록의 종목 목록·시세·정지·기업행사를 확인하세요: '+s+' '+row.date);
    return p;
  }));
  const moves=prices.map(ps=>ps.slice(1).map((p,i)=>p/ps[i]-1));
  const means=moves.map(average);
  const cov=moves.map((xs,i)=>moves.map((ys,j)=>average(xs.map((x,t)=>(x-means[i])*(ys[t]-means[j])))));
  const fits=ix=>{const used=new Map();return ix.every(i=>{
    const n=(used.get(sector[i])??0)+1;used.set(sector[i],n);return n<=capacity;
  });};
  const score=ix=>{
    const mu=average(ix.map(i=>means[i]));
    const variance=average(ix.flatMap(i=>ix.map(j=>cov[i][j])));
    return mu - 5*variance;
  };
  const ranked=roster.map((_,i)=>i).sort((a,b)=>score([b])-score([a])||a-b);
  const greedy=[];
  for(const i of ranked)if(greedy.length<pick&&fits([...greedy,i]))greedy.push(i);
  let best=null,bestScore=-Infinity,count=0;
  take(roster.length,pick,ix=>{
    if(!fits(ix))return;
    count++;
    const s=score(ix);
    if(s>bestScore){best=ix;bestScore=s;}
  });
  if(!best||greedy.length!==pick)throw Error('업종 제한 내에 목표 개수만큼 분산할 수 없습니다.');
  const bench=(name,ix)=>{
    const basket=ix.map(i=>roster[i]).sort();
    let peak=1,drawdown=0,last=1;
    const evalu=sessions.slice(cutoff);
    // Evaluate the same dates for both methods. Do not rebalance or pretend the marks are fills.
    for(const row of evalu){
      const values=ix.map(i=>{
        const p=Object.hasOwn(row.universe,roster[i])?checkedPrice(row.quotes[roster[i]]):null;
        return p==null?null:p/prices[i].at(-1);
      });
      if(values.some(x=>x==null))return {name,basket,trainingScore:score(ix),holdout:null,missingDate:row.date};
      last=fixedCash+(1-fixedCash)*average(values);
      peak=Math.max(peak,last);
      drawdown=Math.max(drawdown,1-last/peak);
    }
    return {name,basket,trainingScore:score(ix),holdout:{endValueMultiple:last,maxDrawdown:drawdown,days:evalu.length}};
  };
  const greedyResult=bench('single-name-rank',greedy),exactResult=bench('exact-covariance-search',best);
  const comparable=greedyResult.holdout!==null&&exactResult.holdout!==null;
  const holdoutEnd=sessions.at(-1).date,holdoutCloseAt=new Date(krxReplaySession(Date.parse(holdoutEnd+'T00:00:00Z'),calendar).close).toISOString();
  return {kind:'krx-quant-benchmark-v1',inputKind,source,trainingEnd:anchor.date,holdoutStart:sessions[cutoff].date,holdoutEnd,holdoutCloseAt,
    chosenCount:pick,feasibleBaskets:count,cashFraction:fixedCash,sectorCap:.30,riskPenalty:5,
    comparison:'조정 신호 종가 기준 고정 바스켓 위험 비교. 비용·배당·체결·실주문·미래 수익 근거 아님.',
    comparable,greedy:greedyResult,exact:exactResult};
}
