import {mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {check,validateResult} from './desktop-check.mjs';
import {subscriptionClient} from '../lib/claude-subscription.js';
import {noDecision,reviewPacket} from '../lib/subscription-review.js';
import {desktopState} from '../public/desktop.js';

async function run() {
  if (process.argv.length!==2) throw Error('사용법: node --env-file-if-exists=.env scripts/subscription-run.mjs');
  const slot=await check();
  if (!slot.file || slot.mode==='duplicate') return slot;
  const packet=JSON.parse(await readFile(slot.file,'utf8'));
  const file=slot.file.replace(/\.json$/,'.result.json');
  let result, failed=false;
  if (['full','urgent'].includes(packet.mode)) {
    const clean=await mkdtemp(join(tmpdir(),'market-desk-claude-'));
    try {
      result=await reviewPacket(packet,subscriptionClient({cwd:clean}),validateResult);
      failed=result.state==='error';
    } catch(error) {
      // Keep the file importable on quota, auth, timeout, or any invalid output.
      // Do not retry via API or publish partial allocation decisions.
      console.error(error instanceof SyntaxError?'Claude JSON 구문 오류':error.message);
      result=noDecision(packet,'구독 분석 실패 또는 제한. 이 슬롯에서는 비중을 변경하지 않습니다.');
      failed=true;
    } finally {
      await rm(clean,{recursive:true,force:true});
    }
  } else {
    result=packet.draft;
    failed=result.state==='error';
  }
  desktopState(result);
  await writeFile(file+'.tmp',JSON.stringify(result,null,2)+'\n',{mode:0o600,flag:'wx'});
  await rename(file+'.tmp',file);
  if (failed) process.exitCode=1;
  return {mode:slot.mode,state:result.state,file,nextAt:slot.nextAt};
}
try {
  console.log(JSON.stringify(await run()));
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
}
