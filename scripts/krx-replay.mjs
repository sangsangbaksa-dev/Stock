import {readFile,stat} from 'node:fs/promises';
import {replayKrxBasket} from '../lib/krx-paper-replay.js';
import {krxCliMessage} from '../lib/krx-cli-message.js';

try {
  const [file,...extra]=process.argv.slice(2);
  if (!file || extra.length) throw Error('사용법: npm run kr:replay -- 가격과 시점별 바스켓.json');
  const info=await stat(file);
  if (!info.isFile()||info.size>64*1024*1024) throw Error('64MB 이하의 일반 JSON 파일을 지정하세요.');
  const bytes=await readFile(file);
  let raw;
  try {raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch {throw Error('원본 UTF-8 JSON을 읽을 수 없습니다.');}
  const input=JSON.parse(raw);
  const replay=replayKrxBasket(input);
  const stress=replayKrxBasket({...input,slippageBps:Math.min(1000,input.slippageBps*2+10),
    participationBps:Math.max(1,Math.floor(input.participationBps/2))});
  console.log(JSON.stringify({base:replay,stress:{slippageBps:Math.min(1000,input.slippageBps*2+10),
    participationBps:Math.max(1,Math.floor(input.participationBps/2)),result:stress}},null,2));
} catch(error) {
  console.error(krxCliMessage(error));
  process.exitCode=1;
}
