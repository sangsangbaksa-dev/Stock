import {readFile,stat} from 'node:fs/promises';
import {runFlowEventStudy} from '../public/krx-flow-events.js';
import {krxCliMessage} from '../lib/krx-cli-message.js';

try {
  const [file,...extra]=process.argv.slice(2);
  if (!file||extra.length) throw Error('사용법: npm run kr:flow-events -- 일별수급입력.json');
  const info=await stat(file);
  if (!info.isFile()||info.size>160*1024*1024) throw Error('160MB 이하의 일반 JSON 파일을 지정하세요.');
  const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readFile(file)));
  console.log(JSON.stringify(runFlowEventStudy(input),null,2));
} catch(error) {
  console.error(krxCliMessage(error));
  process.exitCode=1;
}
