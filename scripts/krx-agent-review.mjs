import {resolve} from 'node:path';
import {getOperatorCommand} from '../lib/krx-operator-command.js';
import {prepareKrxAgentReview} from '../lib/krx-agent-review.js';
import {readKrxPaperWeekFile} from '../lib/krx-paper-week.js';

try{
  const [file,...extra]=process.argv.slice(2);
  if(!file||file.startsWith('-')||extra.length)throw Error('usage');
  const now=new Date();
  const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
  const packet=await readKrxPaperWeekFile(resolve(file));
  const command=await getOperatorCommand(root,now);
  console.log(JSON.stringify(prepareKrxAgentReview(packet,command,now)));
}catch(e){
  console.error(e.message==='usage'?'사용법: npm run kr:agent-review -- 점검파일.json':'점검 원본을 확인하지 못했습니다.');
  process.exitCode=1;
}
