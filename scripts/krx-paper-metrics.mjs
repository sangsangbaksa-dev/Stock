import {resolve} from 'node:path';
import {krxPaperWeekPlanDigest,readKrxPaperWeekFile,validateKrxPaperWeekPlan} from '../lib/krx-paper-week.js';
import {readCommittedKrxPaperMetrics} from '../lib/krx-paper-metrics-commit.js';
try{
  const [planFile,...extra]=process.argv.slice(2);
  if(!planFile||planFile.startsWith('-')||extra.length)throw Error('usage');
  const file=resolve(planFile),root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
  if(process.platform==='win32'&&[file,root].some(path=>!/^[a-z]:[\\/]/i.test(path)))throw Error('local-path');
  const plan=validateKrxPaperWeekPlan(await readKrxPaperWeekFile(file,16384));
  const metrics=await readCommittedKrxPaperMetrics(root,{plan,digest:krxPaperWeekPlanDigest(plan)});
  console.log(JSON.stringify(metrics,null,2));
}catch(error){
  console.error(error.message==='usage'?'사용법: node scripts/krx-paper-metrics.mjs 계획.json':
    '확정된 합성 모의 성과를 확인할 수 없습니다. 미완료·이전 형식·불일치 파일은 성과로 읽지 않습니다.');
  process.exitCode=1;
}
