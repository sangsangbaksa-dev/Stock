import {readFileSync} from 'node:fs';
import {backtestOverfitting} from '../../../public/krx-quant-stats.js';
const d=JSON.parse(readFileSync(process.argv[2],'utf8'));const suf=process.argv[3]||'@10';
const keys=Object.keys(d).filter(k=>k.endsWith(suf));
const rets=nav=>nav.slice(1).map((v,i)=>v/nav[i]-1);
console.log(keys.length,JSON.stringify(backtestOverfitting(keys.map(k=>rets(d[k].nav)))));
