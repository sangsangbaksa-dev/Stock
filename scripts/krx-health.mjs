import {resolve} from 'node:path';
import {readKrxAutoHealth} from '../lib/krx-auto-cycle.js';

const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
const args=process.argv.slice(2);
if (args.length>1 || (args.length===1&&args[0]!=='--provided')) {
  console.error('사용법: npm run kr:health -- [--provided]');
  process.exitCode=1;
} else {
  const source=args.length?'provided':'scheduled';
  try {
    const status=await readKrxAutoHealth(root,source);
    console.log(JSON.stringify(status??{version:1,kind:'krx-auto-health',market:'KRX',source,state:'missing'}));
  } catch {
    console.error('자동 점검 상태를 읽지 못했습니다.');
    process.exitCode=1;
  }
}
