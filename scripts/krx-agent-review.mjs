import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {krxCliMessage} from '../lib/krx-cli-message.js';
import {getOperatorCommand} from '../lib/krx-operator-command.js';
import {prepareKrxAgentReview} from '../lib/krx-agent-review.js';
import {readKrxPaperWeekFile} from '../lib/krx-paper-week.js';

try{
  const [file,auditFile,...extra]=process.argv.slice(2);
  if(!file||file.startsWith('-')||auditFile?.startsWith('-')||extra.length)throw Error('usage');
  // Optional: saved output of `npm run kr:audit -- 감사근거.json > 감사.json`.
  const audit=auditFile?await readFile(resolve(auditFile),'utf8').then(JSON.parse).catch(()=>({})):null;
  const now=new Date();
  const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
  const packet=await readKrxPaperWeekFile(resolve(file));
  const command=await getOperatorCommand(root,now);
  // 엔진 화면이 계획의 신선도를 판단할 수 있게 점검 시각과 작성 시각만 덧붙인다. 판단 내용은 그대로다.
  const plan=prepareKrxAgentReview(packet,command,now,{audit});
  const checkedAt=typeof packet?.draft?.checkedAt==='string'?packet.draft.checkedAt:null;
  console.log(JSON.stringify({...plan,preparedAt:now.toISOString(),...(checkedAt?{checkedAt}:{})}));
}catch(e){
  console.error(e.message==='usage'?'사용법: npm run kr:agent-review -- 점검파일.json [kr-audit결과.json]':
    e.code==='ENOENT'?krxCliMessage(e):'점검 원본을 확인하지 못했습니다.');
  process.exitCode=1;
}
