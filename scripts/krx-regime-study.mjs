import {open} from 'node:fs/promises';
import {krxResearchFileLimit} from '../public/krx-research-format.js';
import {studyKrxRegime} from '../lib/krx-regime-study.js';
try{
  const [file,symbol,...extra]=process.argv.slice(2);
  if(!file||!symbol||extra.length)throw Error('사용법: node scripts/krx-regime-study.mjs 일별연구.json 종목코드');
  const handle=await open(file,'r');
  try{
    const info=await handle.stat();if(!info.isFile()||info.size>krxResearchFileLimit)throw Error('48MiB 이하 일반 JSON 파일이 필요합니다.');
    const data=Buffer.alloc(info.size+1);let n=0;
    while(n<data.length){const {bytesRead}=await handle.read(data,n,data.length-n,null);if(!bytesRead)break;n+=bytesRead;}
    if(n!==info.size)throw Error('읽는 중 파일이 바뀌었습니다.');
    console.log(JSON.stringify(studyKrxRegime(JSON.parse(data.toString('utf8',0,n)),symbol),null,2));
  }finally{await handle.close();}
}catch(error){console.error(error instanceof SyntaxError?'JSON 형식을 확인하세요.':error.code?'지정한 파일을 열 수 없습니다.':error.message);process.exitCode=1;}
