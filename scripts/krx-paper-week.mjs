import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {krxCliMessage} from '../lib/krx-cli-message.js';
import {acquireKrxSchedulerLock} from '../lib/krx-scan-lock.js';
import {readKrxPaperWeekFile,runKrxPaperWeek,validateKrxPaperWeekPlan} from '../lib/krx-paper-week.js';
import {prepareKrxWindowsPaperInvocation,guardKrxWindowsPaperOutputs,makeKrxWindowsPaperEvidenceReader}
  from '../lib/krx-paper-windows-preflight.js';

try {
  const [file,...rest]=process.argv.slice(2);
  const hash=rest[0]?.match(/^--manifest-sha256=([0-9a-f]{64})$/)?.[1];
  if(!file||file.startsWith('--')||rest.length>1||rest.length&&!hash)throw Error('usage');
  const windows=process.platform==='win32',configuredDataDir=process.env.MARKET_DESK_DIR;
  const paths=windows?await prepareKrxWindowsPaperInvocation(file,configuredDataDir):
    {manifest:resolve(file),root:resolve(configuredDataDir||'.market-desk','kr')};
  const {manifest:manifestPath,root}=paths;
  const plan=await readKrxPaperWeekFile(manifestPath,16384,hash??null);
  const normalized=windows?validateKrxPaperWeekPlan(plan):null;
  if(windows)await guardKrxWindowsPaperOutputs(root,normalized);
  await mkdir(root,{recursive:true,mode:0o700});
  // Separate from the observation/model scheduler's mutex and working files.
  const lockFolder=resolve(root,'paper-weeks');
  await mkdir(lockFolder,{recursive:true,mode:0o700});
  const release=await acquireKrxSchedulerLock(lockFolder);
  if(!release)throw Error('busy');
  const options=windows?{read:makeKrxWindowsPaperEvidenceReader(root,normalized,readKrxPaperWeekFile)}:undefined;
  try {console.log(JSON.stringify(await runKrxPaperWeek(root,plan,options)));}
  finally {release();}
} catch(e) {
  console.error(e.message==='usage'?'사용법: npm run kr:paper-week -- 계획.json':
    e.message==='non-local-path'?'모의 운용 계획과 자료는 로컬 드라이브에 두세요.':
    e.message==='invalid-clock'?'모의 점검 시각이 유효하지 않거나 이전보다 이릅니다. PC 시각을 확인한 뒤 다시 실행하세요.':
    e.message==='manifest-mismatch'?'예약 등록 뒤 계획 파일이 바뀌었습니다. 실행을 중지했습니다.':
    e.message==='busy'?'다른 모의 검증 작업이 실행 중입니다.':
    e.message==='paper-metrics-unavailable'?'이전 모의 기록은 남았지만 성과 원본을 다시 확인하지 못했습니다. 결과를 새로 게시하지 않았습니다.':
    ['invalid-plan','invalid-session','invalid-deadline'].includes(e.message)?'모의 운용 계획 형식이 맞지 않아요. kr:paper-week-calendar가 만든 plan.json을 고치지 말고 그대로 쓰세요.':
    e.message==='invalid-calendar'?'모의 운용 계획에는 3주 안의 거래일 5일이 필요해요. 휴장일을 빼고 kr:paper-week-calendar로 다시 만드세요.':
    e.code==='ENOENT'&&process.argv[2]&&e.path===resolve(process.argv[2])?krxCliMessage(e):
    '모의 운용 계획 또는 로컬 기록을 검증하지 못했습니다.');
  process.exitCode=1;
}
