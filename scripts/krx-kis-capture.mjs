import {open,lstat} from 'node:fs/promises';
import {inspectKisMinuteCapture,syntheticKisCapture} from '../lib/krx-kis-capture.js';

const limit=512*1024;
let file;
try{
  const [path,...rest]=process.argv.slice(2);
  if(!path||rest.length)throw Error('사용법: node scripts/krx-kis-capture.mjs <로컬캡처.json>');
  if(path==='--example'){
    console.log(JSON.stringify(syntheticKisCapture(),null,2));
  }else{
    const info=await lstat(path);
    if(!info.isFile()||info.size<2||info.size>limit)throw Error('512 KiB 이하의 일반 JSON 파일이 필요합니다.');
    file=await open(path,'r');
    const opened=await file.stat();
    if(!opened.isFile()||opened.dev!==info.dev||opened.ino!==info.ino||opened.size!==info.size)
      throw Error('읽을 파일이 변경됐습니다.');
    const bytes=Buffer.alloc(info.size+1);
    let used=0;
    while(used<bytes.length){
      const {bytesRead}=await file.read(bytes,used,bytes.length-used,null);
      if(!bytesRead)break;
      used+=bytesRead;
    }
    if(used!==info.size)throw Error('읽는 중 파일 크기가 변경됐습니다.');
    let input;
    try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used)));}
    catch{throw Error('유효한 UTF-8 JSON 캡처가 아닙니다.');}
    const result=inspectKisMinuteCapture(input);
    console.log(JSON.stringify(result,null,2));
    if(result.status!=='complete-label-range')process.exitCode=2;
  }
}catch(error){
  console.error(error.code?'로컬 캡처 파일을 읽을 수 없습니다.':error.message);
  process.exitCode=1;
}finally{await file?.close();}
