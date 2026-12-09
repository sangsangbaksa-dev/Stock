import {open} from 'node:fs/promises';
import {krxResearchFileLimit} from '../public/krx-research-format.js';
import {studyKrxVolatility} from '../lib/krx-volatility-study.js';
try{
  const [path,symbol,...extra]=process.argv.slice(2);
  if(!path||!symbol||extra.length)throw Error('사용법: node scripts/krx-volatility-study.mjs <일별연구.json> <종목코드>');
  const handle=await open(path,'r');
  let input;
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size>krxResearchFileLimit)throw Error('48MiB 이하 일반 JSON 파일을 지정하세요.');
    const buf=Buffer.alloc(info.size+1);
    let read=0;
    while(read<buf.length){
      const {bytesRead}=await handle.read(buf,read,buf.length-read,null);
      if(!bytesRead)break;
      read+=bytesRead;
    }
    if(read!==info.size)throw Error('읽는 중 파일이 변경되었습니다.');
    input=JSON.parse(buf.toString('utf8',0,read));
  }finally{await handle.close();}
  console.log(JSON.stringify(studyKrxVolatility(input,symbol),null,2));
}catch(error){
  console.error(error instanceof SyntaxError?'일별 입력 JSON 형식을 확인하세요.':error.code?'로컬 연구 파일을 읽지 못했습니다.':error.message);
  process.exitCode=1;
}
