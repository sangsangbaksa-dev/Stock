import {readFileSync} from 'node:fs';
import {backtestOverfitting} from '../../../public/krx-quant-stats.js';
import {alignedReturns} from './common-nav.mjs';
const d=JSON.parse(readFileSync(process.argv[2],'utf8'));const suf=process.argv[3]||'@10';
const keys=Object.keys(d).filter(k=>k.endsWith(suf));
const returns=alignedReturns(d,keys);
console.log(keys.length,JSON.stringify(backtestOverfitting(keys.map(k=>returns.get(k)))));
