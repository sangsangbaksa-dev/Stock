import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {runKrxAutomatic} from '../lib/krx-auto.js';

try {
  const [file,...extra]=process.argv.slice(2);
  if (extra.length) throw Error('사용법: npm run kr:auto -- [점검파일.json]');
  const check=file?{file}:JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('./krx-check.mjs',import.meta.url)),'check'],
    {encoding:'utf8',timeout:240000,stdio:['ignore','pipe','inherit']}));
  if (!check.file) console.log(JSON.stringify(check));
  else if (check.mode==='duplicate') console.log(JSON.stringify(check));
  else {
    let observation={...check,reason:'Claude 자동 호출 꺼짐'};
    if (process.env.KRX_AUTO_ENABLED==='true') {
      try { observation=await runKrxAutomatic(resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr'),check.file); }
      catch { observation={mode:'observe',reason:'Claude 검토권 또는 로컬 자료 점검 실패 · 규칙 관찰만 유지'}; }
    }
    if (observation.mode==='watched') console.log(JSON.stringify(observation));
    else console.log(JSON.stringify({...observation,
      fallback:await saveRuleObservation(check.file,{cause:observation.reason})}));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode=1;
}
