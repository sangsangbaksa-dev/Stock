import {open} from 'node:fs/promises';
import {studyKrxDisclosures} from '../lib/krx-news-study.js';
import {krxResearchFileLimit} from '../public/krx-research-format.js';

async function readJson(file,cap){
  const handle=await open(file,'r');
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size>cap)throw Error('일반 JSON 파일의 크기 제한을 확인하세요.');
    const bytes=Buffer.alloc(info.size+1);
    let size=0;
    while(size<bytes.length){
      const {bytesRead}=await handle.read(bytes,size,bytes.length-size,null);
      if(!bytesRead)break;
      size+=bytesRead;
    }
    if(size!==info.size)throw Error('읽는 중 파일이 바뀌었습니다. 저장 후 다시 실행하세요.');
    return JSON.parse(bytes.toString('utf8',0,size));
  }finally{await handle.close();}
}

try{
  const args=process.argv.slice(2);
  if(args.length!==2)throw Error('사용법: node scripts/krx-news-study.mjs <일별공시알림.json> <일별연구입력.json>');
  const diary=await readJson(args[0],16*1024*1024);
  const prices=await readJson(args[1],krxResearchFileLimit);
  console.log(JSON.stringify(studyKrxDisclosures(diary,prices),null,2));
}catch(error){
  console.error(error instanceof SyntaxError?'로컬 JSON 형식을 확인하세요.':error.code?'로컬 입력 파일을 읽을 수 없습니다.':error.message);
  process.exitCode=1;
}
