import {readFile,stat} from 'node:fs/promises';
import {compareKrxResearch,packKrxResearch} from '../public/krx-research.js';
import {krxResearchFileLimit} from '../public/krx-research-format.js';
import {krxCliMessage} from '../lib/krx-cli-message.js';
try {
  const args=process.argv.slice(2);
  const pack=args[0]==='--pack';
  const [file,...extra]=pack?args.slice(1):args;
  if(!file||extra.length) throw Error('사용법: npm run kr:research -- [--pack] 일별연구입력.json');
  const info=await stat(file);
  const cap=pack?160*1024*1024:krxResearchFileLimit;
  if(!info.isFile()||info.size>cap) throw Error((pack?'160':'48')+'MiB 이하 일반 JSON을 지정하세요.');
  const input=JSON.parse(await readFile(file,'utf8'));
  if(pack){
    const output=JSON.stringify(packKrxResearch(input));
    if(Buffer.byteLength(output)+1>krxResearchFileLimit) throw Error('축약 결과가 48MiB를 넘습니다. 연속된 기간을 짧게 다시 설정하세요.');
    console.log(output);
  }else console.log(JSON.stringify(compareKrxResearch(input),null,2));
} catch(error) {
  console.error(krxCliMessage(error));
  process.exitCode=1;
}
