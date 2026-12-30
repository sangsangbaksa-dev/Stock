// 일봉으로 매도 규칙만 대조한다. 주문·계좌·통신·파일 접근은 없다.
import {edgeSignal} from './edge-study.js';
import {exitSignal} from './exit-review.js';
import {simulatedCost} from './trading-cost.js';
import {LIMITS} from './risk.js';
import {isCalendarDay} from './trading-day.js';

export const exitRules=Object.freeze(['hold','trend','trail','confirm','partial']);
const avg=xs=>xs.length?xs.reduce((s,x)=>s+x,0)/xs.length:null;
const round=n=>n===null?null:Math.round(n*100)/100;
const integer=Number.isSafeInteger;
const priced=n=>integer(n)&&n>0&&n<=1e9;
// 시가 주문에 당일 누적 거래량을 쓰면 장 종료 정보를 미리 보게 된다.
const usable=b=>priced(b.open)&&b.openVolume!==0;

function size(price){
  if(price>=LIMITS.perStockKrw)return price<=LIMITS.singleShareKrw?1:0;
  let n=Math.floor(LIMITS.perStockKrw/price);
  while(n>0&&price*n+simulatedCost('buy',price*n)>LIMITS.perStockKrw)n--;
  return n;
}

// 계산일 종가까지만 포함한다. 5일선은 그 전 5개 완료 종가를 사용한다.
export function exitInputs(bars){
  return bars.map((bar,i)=>{
    const signal=i>=60?edgeSignal(bars.slice(i-60,i+1)):null;
    return {date:bar.date,entry:!!signal?.prior,down:!!signal&&signal.trend5<0&&signal.trend20<0,
      ma5:signal?avg(bars.slice(i-5,i).map(b=>b.close)):null};
  });
}

// 같은 시가·같은 수량으로 시작한다. 전일 종가까지 확정한 판단을 다음 시가에 평가한다.
// 지정가 주문의 실제 체결 여부를 재현하지 않는다. 만기까지 남은 수량은 매도 비용을 빼고 평가한다.
export function exitPath(bars,signals,entry,horizon,rule,recheck=false){
  const end=entry+horizon;
  if(!exitRules.includes(rule)||!integer(entry)||entry<1||!integer(horizon)||horizon<1||end>=bars.length)
    throw Error('매도 비교 구간이 올바르지 않습니다.');
  const start=bars[entry],price=start.open;
  const shares=usable(start)?size(price):0;
  if(!shares)return null;
  const debit=price*shares;
  let peak=price,left=shares,proceeds=0,cost=simulatedCost('buy',debit),split=false,units=0;
  let skipped=0,declined=0,unfilled=0;
  const sales=[];
  function sell(i,value,n,kind){
    const amount=value*n;
    sales.push({date:bars[i].date,price:value,shares:n,kind});
    proceeds+=amount;
    cost+=simulatedCost('sell',amount);
    units+=n*(i-entry);
    left-=n;
  }
  for(let i=entry+1;i<=end&&left;i++){
    const prior=bars[i-1],current=bars[i],signal=signals[i-1];
    if(signal.date!==prior.date)throw Error('매도 신호 날짜 불일치');
    if(prior.volume>0)peak=Math.max(peak,prior.close,prior.open||0);
    if(i===end){
      if(!usable(current))unfilled=left;
      sell(i,usable(current)?current.open:prior.close,left,'mark');
      break;
    }
    if(!usable(current)){skipped++;continue;}
    if(rule==='hold'||!prior.volume)continue;
    if(signal.down){sell(i,current.open,left,'trend');break;}
    if(rule==='trend')continue;
    const pos={avg:price,peak};
    const decision=exitSignal(pos,prior.close)?.signal;
    if(!decision)continue;
    // 재검사 실험에서는 시가로 조건을 확인한 뒤, 아직 모르는 종가에 가상 체결한다.
    if(recheck&&exitSignal(pos,current.open)?.signal!==decision){declined++;continue;}
    const value=recheck?current.close:current.open;
    if(decision==='손절 검토'){sell(i,value,left,'stop');break;}
    if(rule==='trail'){sell(i,value,left,'profit');break;}
    if(!signal.ma5||prior.close>=signal.ma5||(recheck&&current.open>=signal.ma5))continue;
    if(rule==='confirm'){sell(i,value,left,'profit');break;}
    if(!split){sell(i,value,Math.ceil(left/2),'partial');split=true;}
  }
  const bp=amount=>amount*10000/debit;
  return {entry:start.date,shares,sales,skipped,declined,unfilled,days:units/shares,early:units<shares*horizon,
    gross:bp(proceeds-debit),net:bp(proceeds-debit-cost),stress:bp(proceeds-debit-2*cost),cost:bp(cost)};
}

function summary(rows,rule){
  const paths=rows.map(row=>row[rule]);
  const mean=key=>round(avg(paths.map(p=>p[key])));
  const tail=paths.map(p=>p.net).sort((a,b)=>a-b).slice(0,Math.ceil(paths.length/10));
  const pairs=rows.map(row=>row[rule].net-row.trend.net);
  const count=key=>paths.reduce((s,p)=>s+p[key],0);
  const rates=key=>round(avg(paths.map(p=>Number(p[key])))*100);
  const n=paths.length;
  return {n,grossBps:mean('gross'),netBps:mean('net'),doubleCostBps:mean('stress'),costBps:mean('cost'),
    tail10Bps:round(avg(tail)),days:mean('days'),earlyPct:n?rates('early'):null,
    fillsPerPath:round(avg(paths.map(p=>p.sales.filter(s=>s.kind!=='mark').length))),
    better:pairs.filter(d=>d>0).length,worse:pairs.filter(d=>d<0).length,
    deltaBps:round(avg(pairs)),skipped:count('skipped'),failedRecheck:count('declined'),
    terminalNoOpen:paths.filter(p=>p.unfilled>0).length};
}

export function studyExits({sessions,series},{start,before,horizon,recheck=false}){
  if(!isCalendarDay(start)||!isCalendarDay(before)||start>=before||!integer(horizon)||horizon<1||
     !Array.isArray(sessions)||!sessions.length||sessions.some((d,i)=>!isCalendarDay(d)||i&&d<=sessions[i-1]))
    throw Error('기간 또는 거래일 순서가 올바르지 않습니다.');
  const rows=[],stats={excluded:0};
  const first=sessions.findIndex(d=>d>=start);
  if(first<61||!series||!Object.keys(series).length)throw Error('61일 준비 기간과 종목 자료가 필요합니다.');
  for(const [symbol,bars] of Object.entries(series)){
    if(!/^\d{6}$/.test(symbol)||!Array.isArray(bars)||bars.length!==sessions.length||
      bars.some((b,i)=>b?.date!==sessions[i]||!priced(b.close)||!integer(b.volume)||b.volume<0||
        !(priced(b.open)||b.volume===0&&(b.open===0||b.open===null))))
      throw Error('종목 일봉이 거래일과 다르거나 가격·거래량이 빠졌습니다.');
    const signals=exitInputs(bars);
    for(let i=first;i+horizon<bars.length&&sessions[i+horizon]<before;i++){
      if(!signals[i-1].entry)continue;
      if(!usable(bars[i])||!size(bars[i].open)){stats.excluded++;continue;}
      const row={symbol,day:bars[i].date,grid:(i-first)%horizon===0};
      for(const rule of exitRules)row[rule]=exitPath(bars,signals,i,horizon,rule,recheck);
      rows.push(row);
    }
  }
  const table=list=>Object.fromEntries(exitRules.map(rule=>[rule,summary(list,rule)]));
  const group=fn=>Object.fromEntries([...new Set(rows.map(fn))].sort().map(k=>[k,table(rows.filter(r=>fn(r)===k))]));
  return {start,before,horizon,recheck,...stats,paths:rows.length,summary:table(rows),
    nonOverlapping:table(rows.filter(r=>r.grid)),years:group(r=>r.day.slice(0,4)),symbols:group(r=>r.symbol)};
}
