import {readFile,stat} from 'node:fs/promises';
import {krxResearchFileLimit} from '../public/krx-research-format.js';
import {runKrxQuantBenchmark} from '../lib/krx-quant-benchmark.js';
import {krxCliMessage} from '../lib/krx-cli-message.js';
try {
  const [file,roster,size='10',...extra]=process.argv.slice(2);
  if(!file||!roster||extra.length||!/^\d+$/.test(size))throw Error('사용법: npm run kr:quant-benchmark -- 일별연구.json 종목코드,종목코드,... 10');
  const info=await stat(file);
  if(!info.isFile()||info.size>krxResearchFileLimit)throw Error('48MiB 이하 일반 연구 JSON이 필요합니다.');
  console.log(JSON.stringify(runKrxQuantBenchmark(JSON.parse(await readFile(file,'utf8')),{symbols:roster.split(','),pick:Number(size)}),null,2));
} catch(error) {
  console.error(krxCliMessage(error));
  process.exitCode=1;
}
