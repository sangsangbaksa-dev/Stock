import {readFileSync} from 'node:fs';
import {deflatedSharpe,signFlipPValue,walkForward,benjaminiHochberg,tearSheet} from '../../../public/krx-quant-stats.js';
const data=JSON.parse(readFileSync(process.argv[2],'utf8'));
const suffix=process.argv[3]||'@10';
const base=process.argv[4]||'V0_turnover@10';
const rets=nav=>nav.slice(1).map((v,i)=>v/nav[i]-1);
const keys=Object.keys(data).filter(k=>k.endsWith(suffix));
const sr=r=>{const m=r.reduce((a,b)=>a+b,0)/r.length;const s=Math.sqrt(r.reduce((a,b)=>a+(b-m)**2,0)/(r.length-1));return m/s;};
const trialSharpes=keys.map(k=>sr(rets(data[k].nav)));
const rows=[],ps=[];
for(const k of keys){
  const r=rets(data[k].nav);
  const b=rets(data[base].nav), bench=rets(data.bench_capw80.nav);
  const ex=r.map((x,i)=>x-b[i]), exB=r.map((x,i)=>x-bench[i]);
  const p=signFlipPValue(ex,{block:21}); ps.push(p);
  rows.push({k,dsr:deflatedSharpe(r,{trials:keys.length,trialSharpes}).probability?.toFixed(3),
    pVsCurrent:p?.toFixed(4),wfVsCurrent:walkForward(ex,4)?.positive+'/4',
    pVsIndex80:signFlipPValue(exB,{block:21})?.toFixed(4),wfVsIndex80:walkForward(exB,4)?.positive+'/4'});
}
const q=benjaminiHochberg(ps);rows.forEach((r,i)=>r.qVsCurrent=q[i]?.toFixed(4));
console.table(rows);
