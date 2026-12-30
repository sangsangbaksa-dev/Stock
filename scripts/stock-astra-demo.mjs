import {homedir} from 'node:os';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {review} from '../lib/stock-astra-review.js';
import {newSimulation,simulate} from '../lib/stock-astra-paper.js';
import {parseKisJson} from '../lib/krx-kis-input.js';

try{
  const plan=parseKisJson(await readFile(join(homedir(),'.market-desk-private','stock-risk-plan.json'),'utf8'));
  const bars=Array.from({length:20},(_,i)=>({c:50000+i*1000}));
  const quote=price=>({bars,price,sector:'synthetic'});
  const quotes={'900001':quote(70000),'900002':quote(36000),'900003':quote(44000)};
  const weights={'900001':800,'900003':800};
  const book=newSimulation(plan);
  book.units['900002']=1;book.cash-=36000;
  const opts=process.argv[2]==='--responses'?{apiKey:process.env.OPENAI_API_KEY}:{};
  if(process.argv.length!==2&&!opts.apiKey)throw Error();
  const first=await review(quotes,weights,book.units,opts);
  const pending=simulate(book,plan,quotes,weights,first,'2026-12-28T00:42:00.000Z');
  const second=await review(quotes,weights,pending.units,opts);
  const final=simulate(pending,plan,quotes,weights,second,'2026-12-28T01:12:00.000Z');
  console.log(JSON.stringify({model:first.model,via:first.via,synthetic:true,
    observations:[Object.values(first.decisions),Object.values(second.decisions)],
    simulatedFills:final.fills.map(x=>x.side),liveOrders:0,brokerRequests:0}));
}catch{console.error('Astra 합성 시험 미확인');process.exitCode=2;}
