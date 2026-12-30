// 목표 비중에서 얼마나 벗어났을 때 다시 맞출지 비교한다. 주문 기능이 없고 내려받은 시세는 저장하지 않는다.
// 사용법: node scripts/rebalance-band-study.mjs
// Node가 프록시 뒤에 있으면 NODE_USE_ENV_PROXY=1을 함께 준다.
// 종목은 결과를 보기 전에 고정했다: 2012년 말 시가총액 상위 보통주 10개. 배당은 빠져 있다.
import {pathToFileURL} from 'node:url';

export const studySymbols=Object.freeze(['005930','005380','005490','012330','000270','032830','051910','015760','009540','055550']);
export const studyBands=Object.freeze([0,50,100,200,300,null]); // bp. null은 처음 산 뒤 그대로 보유
const capital=50_000_000;

export function parseBars(xml){
  return [...xml.matchAll(/data="(\d{8})\|(\d+)\|\d+\|\d+\|(\d+)\|(\d+)"/g)]
    .map(([,date,o,c,v])=>({date,o:+o,c:+c,v:+v})).filter(b=>b.o>0&&b.c>0&&b.v>0);
}

// 전날 종가로 정하고 다음 날 시가에 체결한다. 현금이 모자라면 산 만큼만 산다.
export function simulate(days,{bandBps,target=.08,buyBps=15,sellBps=45}){
  const n=days[0].length,units=Array(n).fill(0);
  let cash=capital,peak=capital,mdd=0,cost=0,traded=0,orders=0,plan=null;
  const values=[];
  for(const day of days){
    if(plan){
      // 매도 먼저
      for(const [i,q] of plan.filter(x=>x[1]<0)){const a=-q*day[i].o,f=a*sellBps/1e4;cash+=a-f;units[i]+=q;cost+=f;traded+=a;orders++;}
      for(const [i,want] of plan.filter(x=>x[1]>0)){
        const q=Math.min(want,Math.floor(cash/(day[i].o*(1+buyBps/1e4))));if(q<=0)continue;
        const a=q*day[i].o,f=a*buyBps/1e4;cash-=a+f;units[i]+=q;cost+=f;traded+=a;orders++;
      }
    }
    const value=cash+units.reduce((s,u,i)=>s+u*day[i].c,0);
    values.push(value);peak=Math.max(peak,value);mdd=Math.min(mdd,value/peak-1);
    plan=day.flatMap((b,i)=>{
      const q=Math.floor(value*target/b.c)-units[i];
      if(!q||units[i]&&(bandBps===null||Math.abs(q)*b.c/value*1e4<bandBps))return [];
      return [[i,q]];
    });
  }
  const years=days.length/246,last=values.at(-1);
  return {total:last/capital-1,annual:(last/capital)**(1/years)-1,mdd,costPct:cost/capital,turnover:traded/2/(values.reduce((a,b)=>a+b)/values.length)/years,orders,values};
}

export function align(series){
  const maps=series.map(s=>new Map(s.map(b=>[b.date,b])));
  return [...maps[0].keys()].filter(d=>maps.every(m=>m.has(d))).sort().map(d=>Object.assign(maps.map(m=>m.get(d)),{date:d}));
}

// 같은 날 수익률 차이를 10거래일씩 묶어 다시 뽑는다. 연 %p의 95% 구간.
export function pairedInterval(a,b,{block=10,draws=2000,seed=7}={}){
  const d=a.slice(1).map((v,i)=>v/a[i]-b[i+1]/b[i]),n=d.length,out=[];
  let s=seed;const rnd=()=>(s=(s*1103515245+12345)%2147483648)/2147483648;
  for(let k=0;k<draws;k++){let sum=0;for(let i=0;i<n;i+=block){const at=Math.floor(rnd()*n);for(let j=0;j<block&&i+j<n;j++)sum+=d[(at+j)%n];}out.push(sum/n*246);}
  out.sort((x,y)=>x-y);
  return [out[Math.floor(draws*.025)],out[Math.floor(draws*.975)]];
}

async function main(){
  const series=[];
  for(const symbol of studySymbols){
    const r=await fetch('https://fchart.stock.naver.com/sise.nhn?timeframe=day&count=3000&requestType=0&symbol='+symbol,{signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw Error('시세 조회 실패 '+r.status);
    series.push(parseBars(await r.text()));
  }
  const all=align(series),pct=x=>(x*100).toFixed(2)+'%';
  const whole=bandBps=>simulate(all,{bandBps}).values;
  console.log('±1%p − 매일 맞춤, 연 수익률 차이 95% 구간:',pairedInterval(whole(100),whole(0)).map(pct).join(' ~ '));
  console.log('주식 비중별(±1%p, 왕복 60bp)');
  console.table(Object.fromEntries([.08,.06,.04].map(target=>{const r=simulate(all,{bandBps:100,target});return [target*1000+'%',{누적:pct(r.total),연환산:pct(r.annual),월평균:pct((1+r.annual)**(1/12)-1),낙폭:pct(r.mdd)}];})));
  for(const [from,to] of [['20140101','20191231'],['20200101','20261230'],['20140101','20261230']]){
    const days=all.filter(d=>d.date>=from&&d.date<=to);
    for(const costs of [{},{buyBps:30,sellBps:90}]){
      console.log(`\n${days[0].date}~${days.at(-1).date} ${days.length}거래일, 왕복비용 ${costs.buyBps?120:60}bp`);
      console.table(Object.fromEntries(studyBands.map(b=>{const r=simulate(days,{bandBps:b,...costs});
        return [b===null?'그대로 보유':b?'±'+b/100+'%p':'매일 맞춤',{누적:pct(r.total),연환산:pct(r.annual),낙폭:pct(r.mdd),비용:pct(r.costPct),연회전:r.turnover.toFixed(2),주문:r.orders}];})));
    }
  }
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href)await main();
