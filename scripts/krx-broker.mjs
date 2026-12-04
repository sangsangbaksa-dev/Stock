import {parseEnv} from 'node:util';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {inquireKisBalance,kisBalanceConfig,loadKrxReviewTickets} from '../lib/krx-broker.js';

try {
  const [command,...args]=process.argv.slice(2);
  if(command==='balance' && (args.length===1 || args.length===2 && args[1]==='--real')){
    // Do not load broker credentials into process.env, the project .env, or Claude.
    const env=parseEnv(await readFile(resolve(args[0]),'utf8'));
    const balance=await inquireKisBalance(kisBalanceConfig(env,{allowReal:args[1]==='--real'}));
    console.log(JSON.stringify(balance,null,2));
  } else if(command==='tickets' && args.length===1){
    const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
    console.log(JSON.stringify(await loadKrxReviewTickets(root,args[0]),null,2));
  } else throw Error('사용법: kr:broker -- balance <전용-KIS-환경파일> [--real] 또는 kr:broker -- tickets <검증원장-파일명>');
} catch(error) {
  // API bodies, URLs, account numbers, and raw input parse errors may contain secrets.
  console.error(error instanceof SyntaxError || error instanceof RangeError || error?.code
    ? '로컬 설정 파일 또는 검증 원장을 읽을 수 없습니다.' : error.message);
  process.exitCode=1;
}
