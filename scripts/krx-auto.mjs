import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {hasKrxFeedAccess} from '../lib/krx-feed-access.js';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {runKrxScreenedAutomatic} from '../lib/krx-auto.js';
import {recoverKrxSlot} from '../lib/krx-auto-recovery.js';
import {runKrxAutoCycle,saveKrxAutoHealth} from '../lib/krx-auto-cycle.js';
import {readKrxAutoReadiness} from '../lib/krx-auto-readiness.js';

const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
const args=process.argv.slice(2),rulesOnly=args[0]==='--rules-only';
const [file,...extra]=rulesOnly?args.slice(1):args;
if (extra.length||file?.startsWith('--')) {
  console.error('사용법: npm run kr:auto -- [--rules-only] [점검파일.json]');
  process.exitCode=1;
} else {
  const enabled=process.env.KRX_AUTO_ENABLED==='true';
  const modelAllowed=at=>hasKrxFeedAccess(root,at,{forModel:true});
  const localOnly=reason=>({mode:'observe',reason});
  let acquiredThisRun=null;
  const {result,failed,health}=await runKrxAutoCycle({
    file,
    checkMarket:()=>{
      const {packetSha256,...check}=JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('./krx-check.mjs',import.meta.url)),'check'],
        {encoding:'utf8',timeout:240000,stdio:['ignore','pipe','inherit']}));
      if(['full','urgent'].includes(check.mode)&&typeof check.file==='string'){
        acquiredThisRun={file:check.file,sha256:typeof packetSha256==='string'&&/^[a-f0-9]{64}$/.test(packetSha256)?packetSha256:null};
      }
      return check;
    },
    runClaude:!rulesOnly&&(enabled||file) ? async packet=>{
      if(file)return localOnly('직접 제공한 파일은 외부 모델 처리 근거를 확인할 수 없어 로컬 규칙으로만 읽습니다.');
      if(packet!==acquiredThisRun?.file)return localOnly('보관된 회차의 외부 모델 처리 근거를 확인할 수 없어 로컬 규칙으로만 복구합니다.');
      if(!acquiredThisRun.sha256)return localOnly('새 시세 원본의 바이트 확인값이 없어 로컬 규칙만 사용합니다.');
      if(!await modelAllowed(new Date()))return localOnly('시세·뉴스 외부 모델 처리 허가 미확인 · 로컬 규칙만 사용');
      return runKrxScreenedAutomatic(root,packet,{authorizeDispatch:modelAllowed,expectedPacketSha256:acquiredThisRun.sha256});
    } : null,
    getReadiness:async input=>readKrxAutoReadiness(root,{...input,enabled,
      feedBlocked:input.source==='scheduled'&&!await hasKrxFeedAccess(root,input.now,{forModel:enabled})}),
    rulesOnly:saveRuleObservation,
    recoverDuplicate:(packet,current)=>recoverKrxSlot(root,packet,current),
  });
  let statusSaved=false;
  try {
    await saveKrxAutoHealth(root,health);
    statusSaved=true;
  } catch {
    console.error('자동 점검 상태를 저장하지 못했습니다. 로컬 저장 폴더의 쓰기 권한을 확인하세요.');
  }
  if (!statusSaved) process.exitCode=1;
  if (failed) {
    console.error(health.state==='feed-blocked'?'자동 이용 권한이 확인된 시세원이 없어 조회하지 않았습니다.':
      health.state==='check-error'?'시세 점검이 실패했습니다. 같은 슬롯은 재시도할 수 있습니다.':
      result.fallback?.mode==='stale'?'미응답 종목의 최신 시세가 부족하거나 만료됐습니다. 모델 응답 수는 유지되지만 이번 회차의 보완 점검은 미완료입니다.':
      '규칙 관찰 파일을 만들지 못했습니다. 입력한 점검 파일과 로컬 저장 권한을 확인하세요.');
    process.exitCode=1;
  }
  console.log(JSON.stringify({...result,health,statusSaved}));
}
