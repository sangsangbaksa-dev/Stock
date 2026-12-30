import {exitSignal} from '../desk-app/lib/exit-review.js';
import {simulatedCost} from '../desk-app/lib/trading-cost.js';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';

// 동일 진입, 다음 관측에서만 조건을 다시 확인한다. 호가·체결 순서가 없어 실체결을 추정하지 않는다.
function replay(avg,qty,rows,trail,multiple=1){
  let peak=avg, pending=null, sold=false, gross=avg*qty, worst=0, high=0;
  const cost=avg*qty+multiple*simulatedCost('buy',avg*qty);
  for(const r of rows){
    if(!sold){
      gross=r.price*qty;
      peak=Math.max(peak,r.price);
      const signal=exitSignal({avg,peak},r.price)?.signal;
      const valid=!r.reference&&!r.locked;
      if(valid&&pending&&pending.day===r.day&&(pending.kind==='sell'||pending.kind===signal))sold=true;
      const action=r.baseAction??r.action;
      const kind=action==='sell'?'sell':trail&&action==='hold'?signal:null;
      pending=valid&&kind?{day:r.day,kind}:null;
    }
    const value=gross-multiple*simulatedCost('sell',gross);
    high=Math.max(high,value);
    worst=Math.max(worst,high-value);
  }
  return {net:gross-multiple*simulatedCost('sell',gross)-cost,worst,sold};
}
const root=join(homedir(),'.market-desk-private','desk-app');
const read=async name=>JSON.parse(await readFile(join(root,name+'.json'),'utf8'));
const {orders}=await read('state'),{judgements}=await read('history');
const series=judgements.filter(r=>!r.paper&&r.price>0).sort((a,b)=>a.at.localeCompare(b.at));
const results=[];
for(const o of orders.filter(o=>o.side==='buy'&&o.filled>0)){
  if(orders.some(t=>t!==o&&t.symbol===o.symbol&&t.filled>0))continue;
  const rows=series.filter(r=>r.symbol===o.symbol&&Date.parse(r.at)>Date.parse(o.createdAt))
    .map(r=>{
      const day=new Date(Date.parse(r.at)+32400000).toISOString().slice(0,10);
      return {...r,day,locked:day===o.day};
    });
  if(rows.length<2)continue;
  results.push([1,2].flatMap(m=>[false,true].map(mode=>replay(o.filledAmount/o.filled,o.filled,rows,mode,m))));
}
console.log('관측 시작·종료',series[0]?.at,series.at(-1)?.at,'종목 수',results.length);
console.log('다음 관측값 비교 · 지정가 체결과 5분 내 미체결 취소는 재현하지 않음');
for(const i of [0,1,2,3])console.log(i%2?'고점 규칙':'기존','비용',i<2?'1배':'2배','순손익(원)',
  results.reduce((sum,r)=>sum+r[i].net,0),'매도 종목',results.filter(r=>r[i].sold).length);
for(const [name,path] of Object.entries({상승후하락:[100,110,106,105,99],하락지속:[100,98,96,95,90],매도전회복:[100,98,96,99,108],매도후반등:[100,98,96,95,108],추세지속:[100,103,105,108,110]})){
 const rows=path.map(price=>({price:price*1000,action:'hold'}));
 console.log(name,...[false,true].map(mode=>replay(100000,1,rows,mode)));
}
