import {homedir} from 'node:os';
import {join} from 'node:path';
import {readKisQuoteReadiness} from '../lib/krx-kis-readiness.js';
try{
  const args=process.argv.slice(2);
  if(args.length!==0&&(args.length!==2||args[0]!=='--day'))throw Error('usage');
  const result=await readKisQuoteReadiness(join(homedir(),'.market-desk-private'),{day:args[1]??null});
  console.log(JSON.stringify(result,null,2));
  if(result.scope.state!=='record-current'||result.inventory&&(result.inventory.state!=='inspected'||!result.inventory.completeRanges||result.inventory.partialRanges||result.inventory.noTradeRanges))process.exitCode=2;
}catch{console.error('사용법: node scripts/krx-kis-readiness.mjs [--day YYYY-MM-DD]');process.exitCode=1;}
