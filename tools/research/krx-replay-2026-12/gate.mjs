import {readFileSync} from 'node:fs';
import {deflatedSharpe,signFlipPValue,walkForwardPaired,benjaminiHochberg} from '../../../public/krx-quant-stats.js';
import {alignedReturns} from './common-nav.mjs';
const data=JSON.parse(readFileSync(process.argv[2],'utf8'));
const suffix=process.argv[3]||'@10';
const base=process.argv[4]||'V0_turnover@10';
const keys=Object.keys(data).filter(k=>k.endsWith(suffix));
if(!keys.length)throw new Error('No variants selected');
const returns=alignedReturns(data,[...keys,base,'bench_capw80']);
const sr=r=>{const m=r.reduce((a,b)=>a+b,0)/r.length;const s=Math.sqrt(r.reduce((a,b)=>a+(b-m)**2,0)/(r.length-1));return m/s;};
const trialSharpes=keys.map(k=>sr(returns.get(k)));
const rows=[],ps=[];
for(const k of keys){
  const r=returns.get(k);
  const b=returns.get(base), bench=returns.get('bench_capw80');
  const ex=r.map((x,i)=>x-b[i]), exB=r.map((x,i)=>x-bench[i]);
  const p=signFlipPValue(ex,{block:21}); ps.push(p);
  rows.push({k,dsr:deflatedSharpe(r,{trials:keys.length,trialSharpes})?.probability?.toFixed(3),
    pVsCurrent:p?.toFixed(4),wfVsCurrent:walkForwardPaired(r,b,4)?`${walkForwardPaired(r,b,4).positive}/4`:null,
    pVsIndex80:signFlipPValue(exB,{block:21})?.toFixed(4),wfVsIndex80:walkForwardPaired(r,bench,4)?`${walkForwardPaired(r,bench,4).positive}/4`:null});
}
const q=benjaminiHochberg(ps);rows.forEach((r,i)=>r.qVsCurrent=q[i]?.toFixed(4));
console.table(rows);
