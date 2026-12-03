import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {runKrxAutomatic} from '../lib/krx-auto.js';

try {
  const [file,...extra]=process.argv.slice(2);
  if (extra.length) throw Error('사용법: npm run kr:auto -- [점검파일.json]');
  const check=file?{file}:JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('./krx-check.mjs',import.meta.url)),'check'],
    {encoding:'utf8',timeout:240000,stdio:['ignore','pipe','inherit']}));
  if (process.env.KRX_AUTO_ENABLED!=='true' || !check.file) console.log(JSON.stringify(check));
  else console.log(JSON.stringify(await runKrxAutomatic(resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr'),check.file)));
} catch (error) {
  console.error(error.message);
  process.exitCode=1;
}
