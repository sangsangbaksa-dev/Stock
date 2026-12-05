import {homedir} from 'node:os';
import {join} from 'node:path';
import {collectLocalKisCapture} from '../lib/krx-kis-capture-store.js';
import {planKisQuoteCapture} from '../lib/krx-kis-readonly-capture.js';

try{
  const [mode,symbol,day,fromLabel,...tail]=process.argv.slice(2);
  if(!['plan','capture'].includes(mode)||!symbol||!day||!fromLabel||
      (mode==='plan'?tail.length!==0:tail.length!==1||tail[0]!=='--use-authorized-kis'))
    throw Error('사용법: node scripts/krx-kis-readonly-capture.mjs plan <종목> <한국 날짜> <시작 HH:mm> 또는 capture <종목> <한국 날짜> <시작 HH:mm> --use-authorized-kis');
  const spec={symbol,day,fromLabel};
  if(mode==='plan'){
    const plan=planKisQuoteCapture(spec);
    console.log(JSON.stringify({mode:'offline-plan',...plan,networkRequests:0,orders:false},null,2));
  }else{
    const record=await collectLocalKisCapture(join(homedir(),'.market-desk-private'),spec);
    console.log(JSON.stringify(record,null,2));
    if(record.status!=='complete-label-range')process.exitCode=2;
  }
}catch(e){
  // Never print paths, provider bodies, token material, or OS/SQLite diagnostic text.
  console.error(e.code||e instanceof SyntaxError?'개인 설정·저장 파일 또는 권한을 확인하세요.':e.message);
  process.exitCode=1;
}
