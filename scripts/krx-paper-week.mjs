import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {acquireKrxSchedulerLock} from '../lib/krx-scan-lock.js';
import {readKrxPaperWeekFile,runKrxPaperWeek} from '../lib/krx-paper-week.js';

try {
  const [file,...rest]=process.argv.slice(2);
  const hash=rest[0]?.match(/^--manifest-sha256=([0-9a-f]{64})$/)?.[1];
  if(!file||file.startsWith('--')||rest.length>1||rest.length&&!hash)throw Error('usage');
  const plan=await readKrxPaperWeekFile(resolve(file),16384,hash??null);
  const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
  await mkdir(root,{recursive:true,mode:0o700});
  // Separate from the observation/model scheduler's mutex and working files.
  const lockFolder=resolve(root,'paper-weeks');
  await mkdir(lockFolder,{recursive:true,mode:0o700});
  const release=await acquireKrxSchedulerLock(lockFolder);
  if(!release)throw Error('busy');
  try {console.log(JSON.stringify(await runKrxPaperWeek(root,plan)));}
  finally {release();}
} catch(e) {
  console.error(e.message==='usage'?'사용법: npm run kr:paper-week -- 계획.json':
    e.message==='manifest-mismatch'?'예약 등록 뒤 계획 파일이 바뀌었습니다. 실행을 중지했습니다.':
    e.message==='busy'?'다른 모의 검증 작업이 실행 중입니다.':'모의 운용 계획 또는 로컬 기록을 검증하지 못했습니다.');
  process.exitCode=1;
}
