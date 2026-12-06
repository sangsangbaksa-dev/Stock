import {readFile,stat} from 'node:fs/promises';
import {compareKrxResearch} from '../public/krx-research.js';
try {
  const [file,...extra]=process.argv.slice(2);
  if(!file||extra.length) throw Error('사용법: npm run kr:research -- 일별연구입력.json');
  const info=await stat(file);
  if(!info.isFile()||info.size>48*1024*1024) throw Error('48MB 이하 일반 JSON을 지정하세요.');
  console.log(JSON.stringify(compareKrxResearch(JSON.parse(await readFile(file,'utf8'))),null,2));
} catch(error) {
  console.error(error instanceof SyntaxError?'JSON 형식을 확인하세요.':error.message);
  process.exitCode=1;
}
